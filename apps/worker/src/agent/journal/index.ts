import { randomUUID } from "node:crypto";
import { types } from "node:util";
import {
  openAgentPayload,
  sealAgentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { jwtPayload } from "../../holder-replay/transport.ts";
import {
  claimsSchema,
  manifestPageSchema,
  maxPageSize,
  maxPlaintextBytes,
  maxSequence,
  pageSchema,
  preparedSchema,
  prepareSchema,
  receiptSchema,
  rowSchema,
  sequenceBytes,
  sessionSchema,
  type AgentJournalReceipt,
  type AgentJournalReference,
  type AgentJournalRow,
  type AgentJournalSession,
  type PreparedAgentEvent,
} from "./schema.ts";
import {
  AgentJournalDenied,
  createJournalTransport,
  rowOverheadBytes,
} from "./transport.ts";

export type {
  AgentJournalReceipt,
  AgentJournalReference,
  AgentJournalSession,
  PreparedAgentEvent,
} from "./schema.ts";
export { maxPlaintextBytes } from "./schema.ts";

const deadlineLimitMs = 10_000;
const maxRecoveryEvents = 256;
const maxRecoveryCiphertextChars = 64 * 1024 * 1024;
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);
const messages = {
  invalid: "The agent journal request is invalid.",
  denied: "Agent journal access was denied.",
  unavailable: "The agent journal operation could not be verified.",
  cancelled: "The agent journal operation was cancelled.",
  timeout: "The agent journal operation timed out.",
} as const;

export class AgentJournalError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.name = "AgentJournalError";
    this.code = code;
  }
}

type JournalTransport = NonNullable<ReturnType<typeof createJournalTransport>>;
type Activity = {
  signal: AbortSignal;
  check: () => void;
};

type OpenedAgentEvent = { receipt: AgentJournalReceipt; plaintext: Buffer };

type JournalOptions = {
  env: NodeJS.ProcessEnv;
  companyKeys: CompanyKeyWrapper;
  readWrappedCompanyKey: (
    companyId: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  timeoutMs?: number;
};

async function resolveSession(
  input: AgentJournalSession,
  transport: JournalTransport,
  activity: Activity,
) {
  const session = sessionSchema.parse(input);
  const { run, runId, accessToken } = session;
  if (run.kind !== "interactive") throw new AgentJournalError("invalid");
  const parsed = claimsSchema.safeParse(jwtPayload(accessToken)?.claims);
  if (!parsed.success || parsed.data.sub !== run.userId) {
    throw new AgentJournalDenied();
  }
  const { exp, ...claims } = parsed.data;
  const check = () => {
    activity.check();
    if (exp * 1000 <= Date.now()) throw new AgentJournalDenied();
  };
  check();
  await transport.verifyUser(accessToken, run.userId, activity.signal);
  check();

  return {
    companyId: run.companyId,
    runId,
    actorId: run.userId,
    check,
    args: {
      p_company_id: run.companyId,
      p_actor_id: run.userId,
      p_membership_id: run.membershipId,
      p_membership_updated_at: run.membershipUpdatedAt,
      p_workspace_scope: run.workspace,
      p_task: run.task,
      p_run_id: runId,
      p_verified_claims: claims,
    },
  };
}

type VerifiedSession = Awaited<ReturnType<typeof resolveSession>>;

function matches(
  row: AgentJournalReceipt,
  session: VerifiedSession,
  expected: AgentJournalReference,
) {
  return (
    row.company_id === session.companyId &&
    row.run_id === session.runId &&
    row.actor_id === session.actorId &&
    row.sequence === expected.sequence &&
    row.payload_id === expected.payloadId &&
    row.purpose === expected.purpose
  );
}

function encryptionContext(
  session: VerifiedSession,
  { payloadId, purpose }: AgentJournalReference,
) {
  return {
    companyId: session.companyId,
    runId: session.runId,
    payloadId,
    purpose,
  };
}

function openEvent(
  key: Buffer,
  session: VerifiedSession,
  expected: AgentJournalReference,
  envelope: unknown,
) {
  const context = encryptionContext(session, expected);
  const bytes = openAgentPayload(key, context, envelope);
  if (
    bytes.byteLength < sequenceBytes ||
    bytes.readUInt32BE(0) !== expected.sequence
  ) {
    bytes.fill(0);
    throw new Error();
  }
  return bytes;
}

function sameEnvelope(
  stored: AgentJournalRow["envelope"],
  prepared: PreparedAgentEvent["envelope"],
) {
  return (
    stored.formatVersion === prepared.formatVersion &&
    stored.nonce === prepared.nonce &&
    stored.tag === prepared.tag &&
    stored.ciphertext === prepared.ciphertext
  );
}

export function createAgentJournal({
  env,
  companyKeys,
  readWrappedCompanyKey,
  timeoutMs = deadlineLimitMs,
}: JournalOptions) {
  const transport = createJournalTransport(env);
  if (
    !transport ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > deadlineLimitMs
  ) {
    return null;
  }

  const journalTransport = transport;

  async function run<Result>(
    cancellation: AbortSignal,
    work: (activity: Activity, rpc: JournalTransport) => Promise<Result>,
  ): Promise<Result> {
    if (cancellation.aborted) throw new AgentJournalError("cancelled");
    const deadline = performance.now() + timeoutMs;
    const timeout = new AbortController();
    const signal = AbortSignal.any([timeout.signal, cancellation]);
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const check = () => {
      if (performance.now() >= deadline) timeout.abort();
      signal.throwIfAborted();
    };
    let onAbort: (() => void) | undefined;
    try {
      const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => reject(new AgentJournalError("cancelled"));
        signal.addEventListener("abort", onAbort, { once: true });
      });
      const pending = work({ signal, check }, journalTransport);
      return await Promise.race([interrupted, pending]);
    } catch (error) {
      if (timeout.signal.aborted || performance.now() >= deadline) {
        throw new AgentJournalError("timeout");
      }
      if (cancellation.aborted) throw new AgentJournalError("cancelled");
      if (error instanceof AgentJournalDenied)
        throw new AgentJournalError("denied");
      if (error instanceof AgentJournalError && error.code === "invalid")
        throw new AgentJournalError("invalid");
      throw new AgentJournalError("unavailable");
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  async function readAfter(
    rpc: JournalTransport,
    session: VerifiedSession,
    sequence: number,
    limit: number,
    activity: Activity,
    ciphertextAllowance?: number,
  ) {
    session.check();
    const reply = await rpc.rpc(
      "read",
      { ...session.args, p_after_sequence: sequence, p_limit: limit },
      limit,
      activity.signal,
      session.check,
      ciphertextAllowance,
    );
    session.check();
    return reply;
  }

  async function readManifest(
    rpc: JournalTransport,
    session: VerifiedSession,
    after: number,
    through: number | null,
    limit: number,
    activity: Activity,
  ) {
    session.check();
    const { rows } = await rpc.rpc(
      "manifest",
      {
        ...session.args,
        p_after_sequence: after,
        p_through_sequence: through,
        p_limit: limit,
      },
      1,
      activity.signal,
      session.check,
    );
    const [page] = manifestPageSchema.parse(rows);
    const head = through ?? page.committed_last_sequence;
    const last = Math.min(after + limit, head);
    if (
      page.company_id !== session.companyId ||
      page.run_id !== session.runId ||
      head > maxRecoveryEvents ||
      page.through_sequence !== head ||
      page.committed_last_sequence !== head ||
      page.next_after_sequence !== (last < head ? last : null) ||
      page.entries.length !== last - after ||
      page.entries.some(({ sequence }, index) => sequence !== after + index + 1)
    ) {
      throw new Error();
    }
    session.check();
    return page;
  }

  async function checkGrant(
    rpc: JournalTransport,
    session: VerifiedSession,
    activity: Activity,
  ) {
    // No later sequence can exist. Check authority without fetching content.
    const { rows } = await readAfter(rpc, session, maxSequence, 1, activity);
    if (rows.length !== 0) throw new Error();
  }

  async function readExact(
    rpc: JournalTransport,
    session: VerifiedSession,
    expected: readonly AgentJournalReference[],
    activity: Activity,
    ciphertextAllowance?: number,
  ) {
    const { rows, bodyBytes } = await readAfter(
      rpc,
      session,
      expected[0].sequence - 1,
      expected.length,
      activity,
      ciphertextAllowance,
    );
    if (rows.length !== expected.length) throw new Error();
    const verified = rows.map((value, index) => {
      const row = rowSchema.parse(value);
      if (!matches(row, session, expected[index])) throw new Error();
      return row;
    });
    return { rows: verified, bodyBytes };
  }

  async function withKey<Result>(
    session: VerifiedSession,
    activity: Activity,
    work: (key: Buffer) => Result,
  ) {
    session.check();
    const { companyId } = session;
    const wrapped = await readWrappedCompanyKey(companyId, activity.signal);
    session.check();
    const key = companyKeys.unwrapCompanyKey(companyId, wrapped);
    try {
      return work(key);
    } finally {
      key.fill(0);
    }
  }

  function readPrepared(input: PreparedAgentEvent, session: VerifiedSession) {
    const parsed = preparedSchema.safeParse(input);
    if (
      !parsed.success ||
      parsed.data.companyId !== session.companyId ||
      parsed.data.runId !== session.runId
    ) {
      throw new AgentJournalError("invalid");
    }
    return parsed.data;
  }

  async function confirm(
    rpc: JournalTransport,
    session: VerifiedSession,
    event: PreparedAgentEvent,
    activity: Activity,
  ) {
    const { rows } = await readExact(rpc, session, [event], activity);
    const { envelope, ...receipt } = rows[0];
    if (!sameEnvelope(envelope, event.envelope)) throw new Error();
    return receipt;
  }

  return {
    prepare(
      input: AgentJournalSession,
      event: { sequence: number; purpose: AgentJournalReference["purpose"] },
      plaintext: Uint8Array,
      signal: AbortSignal,
    ): Promise<PreparedAgentEvent> {
      return run(signal, async (activity, rpc) => {
        const parsed = prepareSchema.safeParse(event);
        if (!parsed.success || !types.isUint8Array(plaintext)) {
          throw new AgentJournalError("invalid");
        }
        const property = (name: string) =>
          Reflect.get(typedArrayPrototype, name, plaintext);
        const buffer: unknown = property("buffer");
        const size: number = property("byteLength");
        if (types.isSharedArrayBuffer(buffer) || size > maxPlaintextBytes) {
          throw new AgentJournalError("invalid");
        }
        // Authenticate the sequence within the sealed plaintext.
        const framed = Buffer.alloc(sequenceBytes + size);
        const clear = () => framed.fill(0);
        let session: VerifiedSession;
        let prepared: PreparedAgentEvent;
        try {
          activity.signal.addEventListener("abort", clear, { once: true });
          framed.writeUInt32BE(parsed.data.sequence, 0);
          framed.set(plaintext, sequenceBytes);
          session = await resolveSession(input, rpc, activity);
          await checkGrant(rpc, session, activity);
          const ref = { ...parsed.data, payloadId: randomUUID() };
          const context = encryptionContext(session, ref);
          const envelope = await withKey(session, activity, (key) =>
            sealAgentPayload(key, context, framed),
          );
          await checkGrant(rpc, session, activity);
          const { companyId, runId } = context;
          prepared = { ...ref, companyId, runId, envelope };
        } finally {
          clear();
          activity.signal.removeEventListener("abort", clear);
        }
        session.check();
        return prepared;
      });
    },

    append(
      input: AgentJournalSession,
      prepared: PreparedAgentEvent,
      signal: AbortSignal,
    ): Promise<AgentJournalReceipt> {
      return run(signal, async (activity, rpc) => {
        const snapshot = preparedSchema.parse(prepared);
        const session = await resolveSession(input, rpc, activity);
        const event = readPrepared(snapshot, session);
        await checkGrant(rpc, session, activity);
        await withKey(session, activity, (key) => {
          openEvent(key, session, event, event.envelope).fill(0);
        });
        session.check();
        const { rows } = await rpc.rpc(
          "append",
          {
            ...session.args,
            p_sequence: event.sequence,
            p_payload_id: event.payloadId,
            p_purpose: event.purpose,
            p_envelope: event.envelope,
          },
          1,
          activity.signal,
          session.check,
        );
        session.check();
        if (rows.length !== 1) throw new Error();
        const proposed = receiptSchema.parse(rows[0]);
        if (!matches(proposed, session, event)) throw new Error();
        const committed = await confirm(rpc, session, event, activity);
        if (proposed.created_at !== committed.created_at) throw new Error();
        session.check();
        return committed;
      });
    },

    confirm(
      input: AgentJournalSession,
      prepared: PreparedAgentEvent,
      signal: AbortSignal,
    ): Promise<AgentJournalReceipt> {
      return run(signal, async (activity, rpc) => {
        const snapshot = preparedSchema.parse(prepared);
        const session = await resolveSession(input, rpc, activity);
        const event = readPrepared(snapshot, session);
        const receipt = await confirm(rpc, session, event, activity);
        await withKey(session, activity, (key) => {
          openEvent(key, session, event, event.envelope).fill(0);
        });
        await checkGrant(rpc, session, activity);
        session.check();
        return receipt;
      });
    },

    recover(
      input: AgentJournalSession,
      signal: AbortSignal,
      nextPlaintextBytes?: number,
    ) {
      return run(signal, async (activity, rpc) => {
        let remainingCiphertextChars = maxRecoveryCiphertextChars;
        if (nextPlaintextBytes !== undefined) {
          if (
            !Number.isInteger(nextPlaintextBytes) ||
            nextPlaintextBytes < 0 ||
            nextPlaintextBytes > maxPlaintextBytes
          ) {
            throw new AgentJournalError("invalid");
          }
          // The prospective event also carries the authenticated sequence prefix.
          remainingCiphertextChars -= Math.ceil(
            ((nextPlaintextBytes + sequenceBytes) * 4) / 3,
          );
        }
        const session = await resolveSession(input, rpc, activity);
        let page = await readManifest(
          rpc,
          session,
          0,
          null,
          maxPageSize,
          activity,
        );
        const head = page.through_sequence;
        if (nextPlaintextBytes !== undefined && head >= maxRecoveryEvents) {
          throw new Error();
        }
        const references: AgentJournalReference[] = [];
        const payloads = new Set<string>();

        while (page.entries.length > 0) {
          const expected = page.entries.map(
            ({ sequence, payload_id: payloadId, purpose }) => ({
              sequence,
              payloadId,
              purpose,
            }),
          );
          for (const { payloadId } of expected) {
            if (payloads.has(payloadId)) throw new Error();
            payloads.add(payloadId);
          }

          const { rows, bodyBytes } = await readExact(
            rpc,
            session,
            expected,
            activity,
            remainingCiphertextChars,
          );
          const pageCiphertextChars = rows.reduce(
            (total, { envelope }) => total + envelope.ciphertext.length,
            0,
          );
          remainingCiphertextChars -= pageCiphertextChars;
          if (
            remainingCiphertextChars < 0 ||
            bodyBytes - pageCiphertextChars > rows.length * rowOverheadBytes
          ) {
            throw new Error();
          }

          await withKey(session, activity, (key) => {
            for (const [index, { envelope }] of rows.entries()) {
              session.check();
              openEvent(key, session, expected[index], envelope).fill(0);
            }
          });
          session.check();
          references.push(...expected);

          if (page.next_after_sequence === null) break;
          page = await readManifest(
            rpc,
            session,
            page.next_after_sequence,
            head,
            maxPageSize,
            activity,
          );
        }

        const final = await readManifest(rpc, session, head, head, 1, activity);
        session.check();
        return {
          committedLastSequence: head,
          runStatus: final.run_status,
          references,
        };
      });
    },

    read(
      input: AgentJournalSession,
      references: readonly AgentJournalReference[],
      signal: AbortSignal,
    ): Promise<OpenedAgentEvent[]> {
      return run(signal, async (activity, rpc) => {
        const expected = pageSchema.parse(references);
        const first = expected[0].sequence;
        const ids = new Set(expected.map(({ payloadId }) => payloadId));
        if (
          expected.some((ref, index) => ref.sequence !== first + index) ||
          ids.size !== expected.length
        ) {
          throw new AgentJournalError("invalid");
        }
        const session = await resolveSession(input, rpc, activity);
        const { rows } = await readExact(rpc, session, expected, activity);
        const opened: OpenedAgentEvent[] = [];
        try {
          await withKey(session, activity, (key) => {
            for (const [index, { envelope, ...receipt }] of rows.entries()) {
              session.check();
              const framed = openEvent(key, session, expected[index], envelope);
              framed.fill(0, 0, sequenceBytes);
              const plaintext = framed.subarray(sequenceBytes);
              opened.push({ receipt, plaintext });
            }
          });
          await checkGrant(rpc, session, activity);
          session.check();
          return opened;
        } catch (error) {
          for (const event of opened) event.plaintext.fill(0);
          throw error;
        }
      });
    },
  };
}
