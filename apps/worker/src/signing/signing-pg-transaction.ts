import { Client } from "pg";
import type { QueryArrayResult } from "pg";
import { PgFixture } from "./pg-driver.fixture.ts";
import {
  matchesSigningSession,
  qualificationExpiry,
  signingSessionProbe,
  syntheticGuestTarget,
} from "./signing-session-profile.ts";
import type { SyntheticGuestQualification } from "./signing-session-profile.ts";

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
  processID?: number;
  parameterName?: string;
  parameterValue?: string;
};

type Exchange = {
  sequence: string[];
  tag?: string;
  backendPid?: number;
  sawNotice?: boolean;
  projectionReceivedAt?: number;
  profileFrames?: ReturnType<typeof observeProfileFrames>;
  ready: () => void;
};

type SyntheticGuestTransport = Readonly<{
  expectWrite(...frames: Buffer[]): void;
  assertWritten(): void;
  reply(...frames: Buffer[]): void;
  destroy(): void;
  destroyed: boolean;
}>;

export type SyntheticGuestConnection = Readonly<{
  transport: SyntheticGuestTransport;
  startup: "qualified-synthetic";
  role: "qualified-guest-code";
  qualification: SyntheticGuestQualification;
}>;

const availableTransports = new WeakMap<SyntheticGuestTransport, PgFixture>();
const maxStartupStatuses = 16;
const maxParameterStatusBytes = 512;
// Leave one slot beyond the longest accepted exchange to detect extra packets.
const maxMessages = maxStartupStatuses + 4;

function validStartup(sequence: string[]): boolean {
  const statuses = sequence.slice(1, -2);
  return (
    sequence[0] === "authenticationOk" &&
    sequence.at(-2) === "backendKeyData" &&
    sequence.at(-1) === "readyForQuery" &&
    statuses.length > 0 &&
    statuses.length <= maxStartupStatuses &&
    statuses.every((name) => name === "parameterStatus")
  );
}

function validParameterStatus(message: WireMessage): boolean {
  const { length, parameterName, parameterValue } = message;
  return (
    length <= maxParameterStatusBytes &&
    typeof parameterName === "string" &&
    parameterName.length > 0 &&
    typeof parameterValue === "string" &&
    length ===
      6 + Buffer.byteLength(parameterName) + Buffer.byteLength(parameterValue)
  );
}

function observeProfileFrames() {
  const packetHeaderBytes = 5;
  const dataRowHeaderBytes = 11;
  const dataRowCode = 0x44;
  const header = Buffer.alloc(dataRowHeaderBytes);
  let filled = 0;
  let payload = 0;
  let invalid = false;

  return {
    read(bytes: Buffer) {
      let offset = 0;
      while (!invalid && offset < bytes.length) {
        if (payload > 0) {
          const skipped = Math.min(payload, bytes.length - offset);
          payload -= skipped;
          offset += skipped;
          continue;
        }

        const target =
          filled >= packetHeaderBytes && header[0] === dataRowCode
            ? dataRowHeaderBytes
            : packetHeaderBytes;
        const copied = bytes.copy(
          header,
          filled,
          offset,
          offset + target - filled,
        );
        filled += copied;
        offset += copied;
        if (filled < target) continue;

        const length = header.readUInt32BE(1);
        if (length < 4) {
          invalid = true;
        } else if (header[0] !== dataRowCode) {
          payload = length - 4;
          filled = 0;
        } else if (length < 10) {
          invalid = true;
        } else if (filled === dataRowHeaderBytes) {
          // The driver's parser does not check that the declared field
          // occupies the whole DataRow packet. Compare the wire lengths
          // before trusting the driver's decoded text.
          payload = length - 10;
          invalid =
            header.readInt16BE(5) !== 1 || header.readInt32BE(7) !== payload;
          filled = 0;
        }
      }
    },
    complete: () => !invalid && filled === 0 && payload === 0,
  };
}

function closeTransport(stream: PgFixture) {
  try {
    stream.destroy();
  } catch {
    // T87: discard teardown causes and preserve the transaction outcome.
  }
}

export function createSyntheticGuestTransport(): SyntheticGuestTransport {
  const stream = new PgFixture();
  const handle: SyntheticGuestTransport = Object.freeze({
    expectWrite: (...frames: Buffer[]) => stream.expectWrite(...frames),
    assertWritten: () => stream.assertWritten(),
    reply: (...frames: Buffer[]) => stream.reply(...frames),
    destroy: () => closeTransport(stream),
    get destroyed() {
      return stream.destroyed;
    },
  });
  availableTransports.set(handle, stream);
  return handle;
}

function singleField(
  result: QueryArrayResult<unknown[]>,
  expectedName: string,
): boolean {
  const field = result.fields[0];
  return (
    result.fields.length === 1 &&
    field?.name === expectedName &&
    field.dataTypeID === 25 &&
    field.format === "text"
  );
}

export function openSyntheticGuestConnection(
  supplied: SyntheticGuestConnection,
) {
  let owned: PgFixture | undefined;
  try {
    const handle = supplied.transport;
    owned = availableTransports.get(handle);
    if (!owned) return undefined;
    const transport = owned;
    availableTransports.delete(handle);

    if (
      supplied.startup !== "qualified-synthetic" ||
      supplied.role !== "qualified-guest-code" ||
      transport.destroyed
    ) {
      closeTransport(transport);
      return undefined;
    }

    const now = Date.now();
    const expiry = qualificationExpiry(supplied.qualification, now);
    if (expiry === undefined) {
      closeTransport(transport);
      return undefined;
    }
    const expiresAt = expiry;
    const qualificationDeadline = performance.now() + expiresAt - now;

    function qualificationCurrent() {
      return (
        Date.now() < expiresAt && performance.now() < qualificationDeadline
      );
    }

    const config = {
      host: syntheticGuestTarget.host,
      port: syntheticGuestTarget.port,
      user: syntheticGuestTarget.login,
      database: syntheticGuestTarget.database,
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
    let backendPid: number | undefined;
    let admitted = false;

    function lost() {
      unusable = true;
      interrupt?.();
    }

    client.on("error", lost);
    client.on("end", lost);
    client.on("notice", () => {});
    transport.on("close", lost);
    transport.on("data", (bytes: Buffer) =>
      exchange?.profileFrames?.read(bytes),
    );

    // The pinned driver truncates command tags when deriving Result.command.
    // Observe full parsed tags and count protocol messages before the driver
    // handles them. Retain neither diagnostic objects nor row data here.
    client.connection.on("message", (message: WireMessage) => {
      if (!exchange) {
        lost();
        return;
      }
      if (message.name === "notice") {
        exchange.sawNotice = true;
        return;
      }

      if (message.name === "backendKeyData") {
        const pid = message.processID;
        if (
          message.length === 12 &&
          typeof pid === "number" &&
          Number.isInteger(pid) &&
          pid > 0
        ) {
          exchange.backendPid = pid;
        }
      }

      if (message.name === "dataRow") {
        exchange.projectionReceivedAt ??= performance.now();
      }

      if (exchange.sequence.length < maxMessages) {
        const malformed =
          (message.name === "authenticationOk" && message.length !== 8) ||
          (message.name === "parameterStatus" &&
            !validParameterStatus(message)) ||
          (message.name === "dataRow" && message.fields?.length !== 1);
        exchange.sequence.push(malformed ? "invalid" : message.name);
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
      {
        dispatchDeadline = deadline,
        profileFrames,
      }: {
        dispatchDeadline?: number;
        profileFrames?: ReturnType<typeof observeProfileFrames>;
      } = {},
    ) {
      const sequence: string[] = [];
      const finished = await until(deadline, signal, async () => {
        const ready = new Promise<void>((resolve) => {
          exchange = { sequence, ready: resolve, profileFrames };
        });
        if (
          signal?.aborted ||
          performance.now() >= Math.min(dispatchDeadline, deadline)
        ) {
          exchange = undefined;
          return undefined;
        }

        synchronized = false;
        const [value] = await Promise.all([
          start().then(
            (result) => result,
            () => undefined,
          ),
          ready,
        ]);
        return {
          value,
          tag: exchange?.tag,
          backendPid: exchange?.backendPid,
          sawNotice: exchange?.sawNotice,
          projectionReceivedAt: exchange?.projectionReceivedAt,
        };
      });
      exchange = undefined;
      return synchronized && !unusable && finished
        ? { ...finished, sequence }
        : undefined;
    }

    async function checkProfile(
      state: "I" | "T",
      pid: number,
      deadline: number,
      signal?: AbortSignal,
    ) {
      if (
        !synchronized ||
        client.getTransactionStatus() !== state ||
        !qualificationCurrent()
      ) {
        return false;
      }

      const query = {
        text: signingSessionProbe,
        rowMode: "array" as const,
        types: { getTypeParser: () => (value: string) => value },
      };
      const profileFrames = observeProfileFrames();
      const checked = await observe(
        Math.min(deadline, qualificationDeadline),
        signal,
        () => client.query<unknown[]>(query),
        { profileFrames },
      );
      const result = checked?.value;
      const row = result?.rows[0];
      const objectId: unknown = result?.oid;
      return (
        qualificationCurrent() &&
        checked?.sawNotice !== true &&
        checked?.sequence.join(" ") ===
          "rowDescription dataRow commandComplete readyForQuery" &&
        profileFrames.complete() &&
        checked.tag === "SELECT 1" &&
        result?.command === "SELECT" &&
        objectId === null &&
        result.rowCount === 1 &&
        result.rows.length === 1 &&
        singleField(result, "profile") &&
        row?.length === 1 &&
        matchesSigningSession(row[0], pid) &&
        client.getTransactionStatus() === state
      );
    }

    async function start(deadline: number, signal?: AbortSignal) {
      const startup = await observe(
        Math.min(deadline, qualificationDeadline),
        signal,
        () => client.connect(),
      );
      if (
        startup?.value === undefined ||
        startup.sawNotice ||
        !validStartup(startup.sequence) ||
        startup.backendPid === undefined ||
        !(await checkProfile("I", startup.backendPid, deadline, signal))
      ) {
        return false;
      }

      backendPid = startup.backendPid;
      return true;
    }

    async function admitTransaction(deadline: number, signal?: AbortSignal) {
      admitted =
        backendPid !== undefined &&
        (await checkProfile("T", backendPid, deadline, signal));
      return admitted;
    }

    async function run(
      command: Command,
      deadline: number,
      {
        signal,
        bind,
        onDispatch,
        dispatchDeadline,
      }: {
        signal?: AbortSignal;
        bind?: Buffer;
        onDispatch?: () => void;
        dispatchDeadline?: number;
      } = {},
    ) {
      const extended = command === "prepare" || command === "finish";
      if (
        !synchronized ||
        extended !== (bind !== undefined) ||
        (extended && (!admitted || !qualificationCurrent())) ||
        (command === "begin" &&
          (backendPid === undefined || client.getTransactionStatus() !== "I"))
      ) {
        return undefined;
      }
      if (!extended) admitted = false;

      const query = {
        text: sql[command],
        ...(bind ? { values: [bind] as [Buffer] } : {}),
        rowMode: "array" as const,
        // Use the checked text column without global parser overrides.
        types: { getTypeParser: () => (value: string) => value },
      };
      const completed = await observe(
        extended ? Math.min(deadline, qualificationDeadline) : deadline,
        signal,
        () => {
          onDispatch?.();
          return client.query<unknown[], [Buffer]>(query);
        },
        { dispatchDeadline },
      );
      const result = completed?.value;
      const objectId: unknown = result?.oid;
      if (!completed || !result || Array.isArray(result) || objectId !== null) {
        return undefined;
      }

      if (extended) {
        const row = result.rows[0];
        if (
          completed.sequence.join(" ") ===
            "parseComplete bindComplete rowDescription dataRow commandComplete readyForQuery" &&
          completed.tag === "SELECT 1" &&
          result.command === "SELECT" &&
          result.rowCount === 1 &&
          result.rows.length === 1 &&
          row?.length === 1 &&
          singleField(result, "frame") &&
          client.getTransactionStatus() === "T" &&
          typeof row[0] === "string" &&
          completed.projectionReceivedAt !== undefined
        ) {
          return { text: row[0], receivedAt: completed.projectionReceivedAt };
        }
        return undefined;
      }

      const expected = command.toUpperCase();
      const tag = completed.tag;
      if (
        completed.sequence.join(" ") === "commandComplete readyForQuery" &&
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
      admitTransaction,
      canRollback: () =>
        synchronized &&
        ["T", "E"].includes(client.getTransactionStatus() ?? ""),
      close: () => closeTransport(transport),
    };
  } catch {
    if (owned) closeTransport(owned);
    return undefined;
  }
}
