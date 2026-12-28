import { Duplex } from "node:stream";
import { Client } from "pg";
import type { QueryArrayResult } from "pg";

const sql = {
  begin: "BEGIN ISOLATION LEVEL READ COMMITTED",
  prepare:
    "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.prepare_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame",
  finish:
    "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.finish_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame",
  commit: "COMMIT",
  rollback: "ROLLBACK",
} as const;

type Command = keyof typeof sql;
type WireMessage = {
  name: string;
  length: number;
  text?: string;
  status?: string;
  fields?: unknown[];
};

type Exchange = {
  sequence: string[];
  tag?: string;
  ready: () => void;
};

export type SyntheticGuestConnection = Readonly<{
  transport: Duplex & { connect(): unknown; setNoDelay(): unknown };
  startup: "qualified-synthetic";
  role: "qualified-guest-code";
}>;

const usedTransports = new WeakSet<Duplex>();
const maxMessages = 7;

function singleField(result: QueryArrayResult<unknown[]>): boolean {
  const field = result.fields[0];
  return (
    result.fields.length === 1 &&
    field?.name === "frame" &&
    field.dataTypeID === 25 &&
    field.format === "text"
  );
}

export function openSyntheticGuestConnection(
  supplied: SyntheticGuestConnection,
) {
  const { transport } = supplied;
  if (!(transport instanceof Duplex) || usedTransports.has(transport)) {
    return undefined;
  }
  usedTransports.add(transport);

  if (
    supplied.startup !== "qualified-synthetic" ||
    supplied.role !== "qualified-guest-code" ||
    transport.destroyed
  ) {
    transport.destroy();
    return undefined;
  }

  try {
    const config = {
      host: "fixture.invalid",
      port: 5432,
      user: "fixture",
      database: "fixture",
      application_name: "fixture",
      options: "-c TimeZone=UTC",
      replication: "false",
      ssl: false,
      sslnegotiation: "postgres" as const,
      pipeline: false,
      stream: () => transport,
      password: () => {
        throw new Error("Unexpected fixture authentication request");
      },
    };
    const client = new Client(config);
    let exchange: Exchange | undefined;
    let synchronized = false;
    let unusable = false;
    let interrupt: (() => void) | undefined;

    function lost() {
      unusable = true;
      interrupt?.();
    }

    client.on("error", lost);
    client.on("end", lost);
    client.on("notice", () => {});
    transport.on("close", lost);

    // The pinned driver truncates command tags when deriving Result.command.
    // Observe full parsed tags and count protocol messages before the driver
    // handles them. Retain neither diagnostic objects nor row data here.
    client.connection.on("message", (message: WireMessage) => {
      if (message.name === "notice") return;
      if (!exchange) {
        lost();
        return;
      }

      if (exchange.sequence.length < maxMessages) {
        exchange.sequence.push(
          message.name === "dataRow" && message.fields?.length !== 1
            ? "invalid"
            : message.name,
        );
      }

      if (message.name === "commandComplete") {
        const tag = message.text;
        if (
          tag !== undefined &&
          tag.length <= 8 &&
          message.length === tag.length + 5 &&
          ["BEGIN", "SELECT 1", "COMMIT", "ROLLBACK"].includes(tag)
        ) {
          exchange.tag = tag;
        } else {
          exchange.tag = undefined;
        }
      } else if (message.name === "readyForQuery") {
        synchronized =
          message.length === 5 &&
          (message.status === "I" ||
            message.status === "T" ||
            message.status === "E");
        exchange.ready();
      }
    });

    async function until<T>(
      deadline: number,
      signal: AbortSignal | undefined,
      start: () => Promise<T>,
    ): Promise<T | undefined> {
      if (unusable || transport.destroyed || signal?.aborted) return undefined;
      const remaining = deadline - performance.now();
      if (remaining <= 0) return undefined;

      return new Promise((resolve) => {
        const stop = () => settle(undefined);
        const timer = setTimeout(stop, remaining);

        function settle(value: T | undefined) {
          clearTimeout(timer);
          signal?.removeEventListener("abort", stop);
          if (interrupt !== stop) return;
          interrupt = undefined;
          resolve(
            !unusable &&
              !transport.destroyed &&
              !signal?.aborted &&
              performance.now() < deadline
              ? value
              : undefined,
          );
        }

        interrupt = stop;
        signal?.addEventListener("abort", stop, { once: true });
        try {
          void start().then(settle, stop);
        } catch {
          stop();
        }
      });
    }

    async function observe<T>(
      deadline: number,
      signal: AbortSignal | undefined,
      start: () => Promise<T>,
    ) {
      const sequence: string[] = [];
      const finished = await until(deadline, signal, async () => {
        synchronized = false;
        const ready = new Promise<void>((resolve) => {
          exchange = { sequence, ready: resolve };
        });
        const [value] = await Promise.all([
          start().then(
            (result) => result,
            () => undefined,
          ),
          ready,
        ]);
        return { value, tag: exchange?.tag };
      });
      exchange = undefined;
      return synchronized && !unusable && finished
        ? { ...finished, sequence: sequence.join(" ") }
        : undefined;
    }

    async function start(deadline: number, signal?: AbortSignal) {
      const startup = await observe(deadline, signal, () => client.connect());
      return (
        startup?.value !== undefined &&
        startup.sequence === "authenticationOk readyForQuery" &&
        client.getTransactionStatus() === "I"
      );
    }

    async function run(
      command: Command,
      deadline: number,
      signal?: AbortSignal,
      bind?: Buffer,
      onDispatch?: () => void,
    ) {
      const extended = command === "prepare" || command === "finish";
      if (!synchronized || extended !== (bind !== undefined)) {
        return undefined;
      }

      const completed = await observe(deadline, signal, () => {
        onDispatch?.();
        return client.query<unknown[], [Buffer]>({
          text: sql[command],
          ...(bind ? { values: [bind] } : {}),
          rowMode: "array",
          // Use the checked text column without global parser overrides.
          types: { getTypeParser: () => (value: string) => value },
        });
      });
      const result = completed?.value;
      const objectId: unknown = result?.oid;
      if (!completed || !result || Array.isArray(result) || objectId !== null) {
        return undefined;
      }

      if (extended) {
        const row = result.rows[0];
        if (
          completed.sequence ===
            "parseComplete bindComplete rowDescription dataRow commandComplete readyForQuery" &&
          completed.tag === "SELECT 1" &&
          result.command === "SELECT" &&
          result.rowCount === 1 &&
          result.rows.length === 1 &&
          row?.length === 1 &&
          singleField(result) &&
          client.getTransactionStatus() === "T" &&
          typeof row[0] === "string"
        ) {
          return row[0];
        }
        return undefined;
      }

      const expected = command.toUpperCase();
      const tag = completed.tag;
      if (
        completed.sequence === "commandComplete readyForQuery" &&
        (tag === expected || (command === "commit" && tag === "ROLLBACK")) &&
        tag === result.command &&
        result.rowCount === null &&
        result.fields.length === 0 &&
        result.rows.length === 0 &&
        client.getTransactionStatus() === (command === "begin" ? "T" : "I")
      ) {
        return tag;
      }
    }

    return {
      start,
      run,
      canRollback: () =>
        synchronized &&
        ["T", "E"].includes(client.getTransactionStatus() ?? ""),
      close: () => transport.destroy(),
    };
  } catch {
    transport.destroy();
    return undefined;
  }
}
