import { Client } from "pg";
import type { QueryArrayResult } from "pg";
import {
  maxSigningGuestStartFrameBytes,
  signingGuestStartStatement,
  signingGuestStartSuccess,
} from "./guest-start-frame.ts";
import {
  PgFixture,
  command as commandFrame,
  frame,
  projectedText,
  ready as readyFrame,
} from "./pg-driver.fixture.ts";
import {
  matchesSigningSession,
  qualificationExpiry,
  signingSessionProbe,
  syntheticGuestTarget,
} from "./signing-session-profile.ts";
import type {
  SyntheticGuestQualification,
  SyntheticGuestRecoveryQualification,
  SyntheticGuestStartQualification,
} from "./signing-session-profile.ts";

const sql = {
  begin: "BEGIN ISOLATION LEVEL READ COMMITTED",
  prepare:
    "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.prepare_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame",
  finish:
    "SELECT pg_catalog.replace(pg_catalog.encode(signing_private.finish_guest_code($1::bytea), 'base64'), pg_catalog.chr(10), '')::text AS frame",
  createStart: signingGuestStartStatement,
  recoverSign:
    "SELECT signing_receipt_recovery.recover_sign($1::bytea) AS outcome",
  recoverView:
    "SELECT signing_receipt_recovery.recover_view($1::bytea) AS outcome",
  commit: "COMMIT",
  rollback: "ROLLBACK",
} as const;

type Workload = "guest-code" | "guest-start" | "guest-recovery";
type Command<W extends Workload> =
  | "begin"
  | "commit"
  | "rollback"
  | (W extends "guest-start"
      ? "createStart"
      : W extends "guest-recovery"
        ? "recoverSign" | "recoverView"
        : "prepare" | "finish");

type WireEvidence = {
  read: (bytes: Buffer) => void;
  complete: () => boolean;
};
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
  wireEvidence?: WireEvidence;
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

export type SyntheticGuestStartConnection = Readonly<{
  transport: SyntheticGuestTransport;
  startup: "qualified-synthetic";
  role: "qualified-guest-start";
  qualification: SyntheticGuestStartQualification;
}>;

export type SyntheticGuestRecoveryConnection = Readonly<{
  transport: SyntheticGuestTransport;
  startup: "qualified-synthetic";
  role: "qualified-guest-recovery";
  qualification: SyntheticGuestRecoveryQualification;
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

// The probe selects one computed, unconstrained text column. Match the
// complete RowDescription because the driver can leave bytes unread.
const profileRowDescription = Buffer.from(
  [
    "54000000200001", // RowDescription, length 32, one column
    Buffer.from("profile\0", "ascii").toString("hex"),
    "000000000000", // no source table or attribute
    "00000019", // text OID
    "ffff", // variable width
    "ffffffff", // no type modifier
    "0000", // text format
  ].join(""),
  "hex",
);

function observeProfileFrames(state: "I" | "T") {
  const dataRowHeader = Buffer.alloc(11);
  const commandTag = Buffer.from("SELECT 1\0", "ascii");
  const expectedEnd = Buffer.concat([
    Buffer.from([0x43, 0, 0, 0, 4 + commandTag.length]),
    commandTag,
    Buffer.from([0x5a, 0, 0, 0, 5, state.charCodeAt(0)]),
  ]);
  let descriptionRead = 0;
  let headerRead = 0;
  let rowBytes = 0;
  let endRead = 0;
  let invalid = false;

  return {
    read(bytes: Buffer) {
      if (invalid) return;

      const descriptionBytes = Math.min(
        profileRowDescription.length - descriptionRead,
        bytes.length,
      );
      const expectedDescription = profileRowDescription.subarray(
        descriptionRead,
        descriptionRead + descriptionBytes,
      );
      if (!bytes.subarray(0, descriptionBytes).equals(expectedDescription)) {
        invalid = true;
        return;
      }
      descriptionRead += descriptionBytes;
      let offset = descriptionBytes;

      if (headerRead < dataRowHeader.length) {
        const copied = bytes.copy(dataRowHeader, headerRead, offset);
        headerRead += copied;
        offset += copied;
        if (headerRead < dataRowHeader.length) return;

        // The length includes itself, the field count and the field length.
        rowBytes = dataRowHeader.readUInt32BE(1) - 10;
        if (
          dataRowHeader[0] !== 0x44 ||
          rowBytes <= 0 ||
          dataRowHeader.readInt16BE(5) !== 1 ||
          dataRowHeader.readInt32BE(7) !== rowBytes
        ) {
          invalid = true;
          return;
        }
      }

      // The driver's decoded row is validated separately. Retain no row bytes.
      const skipped = Math.min(rowBytes, bytes.length - offset);
      rowBytes -= skipped;
      const tail = bytes.subarray(offset + skipped);
      invalid = !tail.equals(
        expectedEnd.subarray(endRead, endRead + tail.length),
      );
      endRead += tail.length;
    },
    complete: () => !invalid && endRead === expectedEnd.length,
  };
}

// Check raw bytes as well as the parsed sequence. The parser can ignore
// trailing bytes in frames whose normalized result otherwise looks valid.
const guestStartReplies = {
  begin: [Buffer.concat([commandFrame("BEGIN"), readyFrame("T")])],
  createStart: [
    Buffer.concat([
      frame("1"),
      frame("2"),
      ...projectedText(signingGuestStartSuccess, "outcome"),
      commandFrame("SELECT 1"),
      readyFrame("T"),
    ]),
  ],
  commit: [
    Buffer.concat([commandFrame("COMMIT"), readyFrame("I")]),
    Buffer.concat([commandFrame("ROLLBACK"), readyFrame("I")]),
  ],
  rollback: [Buffer.concat([commandFrame("ROLLBACK"), readyFrame("I")])],
} as const;

const receiptReplies = ["session_created", "metered_denial"].map((outcome) =>
  Buffer.concat([
    frame("1"),
    frame("2"),
    ...projectedText(outcome, "outcome"),
    commandFrame("SELECT 1"),
    readyFrame("T"),
  ]),
);

function observeBoundedFrames(
  command: keyof typeof sql,
): WireEvidence | undefined {
  if (command === "prepare" || command === "finish") return undefined;
  let candidates: readonly Buffer[] =
    command === "recoverSign" || command === "recoverView"
      ? receiptReplies
      : guestStartReplies[command];
  let offset = 0;
  return {
    read(bytes) {
      candidates = candidates.filter((candidate) =>
        bytes.equals(candidate.subarray(offset, offset + bytes.length)),
      );
      offset += bytes.length;
    },
    complete: () => candidates.some((candidate) => offset === candidate.length),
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
  return openGuestConnection(supplied, "guest-code");
}

export function openSyntheticGuestStartConnection(
  supplied: SyntheticGuestStartConnection,
) {
  return openGuestConnection(supplied, "guest-start");
}

export function openSyntheticGuestRecoveryConnection(
  supplied: SyntheticGuestRecoveryConnection,
) {
  return openGuestConnection(supplied, "guest-recovery");
}

function openGuestConnection<W extends Workload>(
  supplied:
    | SyntheticGuestConnection
    | SyntheticGuestStartConnection
    | SyntheticGuestRecoveryConnection,
  workload: W,
) {
  let owned: PgFixture | undefined;
  try {
    const handle = supplied.transport;
    owned = availableTransports.get(handle);
    if (!owned) return undefined;
    const transport = owned;
    availableTransports.delete(handle);

    const forStart = workload === "guest-start";
    const forRecovery = workload === "guest-recovery";
    const role = `qualified-${workload}`;
    if (
      supplied.startup !== "qualified-synthetic" ||
      supplied.role !== role ||
      transport.destroyed
    ) {
      closeTransport(transport);
      return undefined;
    }

    const now = Date.now();
    const expiry = qualificationExpiry(supplied.qualification, now, workload);
    if (expiry === undefined) {
      closeTransport(transport);
      return undefined;
    }
    const expiresAt = expiry;
    const qualificationDeadline = performance.now() + (expiresAt - now);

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
    let startDispatched = false;
    let startAccepted = false;
    let recoveryDispatched = false;
    let recoveryAccepted = false;

    function lost() {
      unusable = true;
      interrupt?.();
    }

    client.on("error", lost);
    client.on("end", lost);
    client.on("notice", () => {});
    transport.on("close", lost);
    transport.on("data", (bytes: Buffer) =>
      exchange?.wireEvidence?.read(bytes),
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
        wireEvidence,
      }: {
        dispatchDeadline?: number;
        wireEvidence?: WireEvidence;
      } = {},
    ) {
      const sequence: string[] = [];
      const finished = await until(deadline, signal, async () => {
        const ready = new Promise<void>((resolve) => {
          exchange = { sequence, ready: resolve, wireEvidence };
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
      const profileFrames = observeProfileFrames(state);
      const checked = await observe(
        Math.min(deadline, qualificationDeadline),
        signal,
        () => client.query<unknown[]>(query),
        { wireEvidence: profileFrames },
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
      command: Command<W>,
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
      const createStart = command === "createStart";
      const recover = command === "recoverSign" || command === "recoverView";
      const extended =
        createStart || recover || command === "prepare" || command === "finish";
      const bounded = forStart || forRecovery;
      const requireCurrent = extended || (bounded && command !== "rollback");
      if (
        !synchronized ||
        extended !== (bind !== undefined) ||
        (requireCurrent && !qualificationCurrent()) ||
        (extended &&
          (!admitted ||
            createStart !== forStart ||
            recover !== forRecovery ||
            (recover &&
              (recoveryDispatched ||
                bind?.length !== 80 ||
                client.getTransactionStatus() !== "T")) ||
            (createStart &&
              (startDispatched ||
                !bind?.length ||
                bind.length > maxSigningGuestStartFrameBytes ||
                client.getTransactionStatus() !== "T")))) ||
        (forStart && command === "commit" && !startAccepted) ||
        (forRecovery && command === "commit" && !recoveryAccepted) ||
        (command === "begin" &&
          (backendPid === undefined || client.getTransactionStatus() !== "I"))
      ) {
        return undefined;
      }
      if (!extended) admitted = false;

      const wireEvidence = bounded ? observeBoundedFrames(command) : undefined;
      const query = {
        text: sql[command],
        ...(createStart || recover ? { queryMode: "extended" as const } : {}),
        ...(bind ? { values: [bind] as [Buffer] } : {}),
        rowMode: "array" as const,
        // Use the checked text column without global parser overrides.
        types: { getTypeParser: () => (value: string) => value },
      };
      const completed = await observe(
        requireCurrent ? Math.min(deadline, qualificationDeadline) : deadline,
        signal,
        () => {
          if (createStart) startDispatched = true;
          if (recover) recoveryDispatched = true;
          onDispatch?.();
          return client.query<unknown[], [Buffer]>(query);
        },
        { dispatchDeadline, wireEvidence },
      );
      const result = completed?.value;
      const objectId: unknown = result?.oid;
      if (
        !completed ||
        !result ||
        Array.isArray(result) ||
        objectId !== null ||
        (wireEvidence && !wireEvidence.complete()) ||
        (bounded && requireCurrent && !qualificationCurrent())
      ) {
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
          singleField(result, createStart || recover ? "outcome" : "frame") &&
          client.getTransactionStatus() === "T" &&
          typeof row[0] === "string" &&
          (!createStart || row[0] === signingGuestStartSuccess) &&
          completed.projectionReceivedAt !== undefined
        ) {
          if (createStart) startAccepted = true;
          if (recover) recoveryAccepted = true;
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
      qualificationCurrent,
      get backendPid() {
        return backendPid;
      },
      canRollback: () =>
        !unusable &&
        synchronized &&
        ["T", "E"].includes(client.getTransactionStatus() ?? ""),
      close: () => closeTransport(transport),
    };
  } catch {
    if (owned) closeTransport(owned);
    return undefined;
  }
}
