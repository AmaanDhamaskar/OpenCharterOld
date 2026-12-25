import { randomUUID } from "node:crypto";
import { types } from "node:util";
import {
  openAgentPayload,
  sealAgentPayload,
  type CompanyKeyWrapper,
} from "@opencharter/signing";
import { jwtPayload } from "../../holder-replay/transport.ts";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import type { JobJournalOperation } from "../invocations/job-journal.ts";
import { resolveInteractiveJournalKey } from "./interactive-key.ts";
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

export type JournalKeyOptions = {
  companyKeys: CompanyKeyWrapper;
  readWrappedCompanyKey: (
    companyId: string,
    signal: AbortSignal,
  ) => Promise<unknown>;
  timeoutMs?: number;
};

type KeyOptions = Omit<JournalKeyOptions, "readWrappedCompanyKey"> &
  Partial<Pick<JournalKeyOptions, "readWrappedCompanyKey">>;

type VerifiedBinding = {
  companyId: string;
  runId: string;
  actorId?: string;
  committedHead?: number;
  check(): void;
  verifyKeyAccess?(): Promise<void>;
  readKey?(owner?: RunInvocationOwnership): Promise<unknown>;
  confirmDescriptor?(event: AgentJournalReference): Promise<void>;
  request(
    call: JobJournalOperation,
    signal: AbortSignal,
    ciphertextAllowance?: number,
  ): Promise<{ rows: unknown[]; bodyBytes: number }>;
};

async function resolveSession(
  input: AgentJournalSession,
  transport: JournalTransport,
  companyKeys: CompanyKeyWrapper,
  activity: Activity,
): Promise<VerifiedBinding> {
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

  const args = {
    p_company_id: run.companyId,
    p_actor_id: run.userId,
    p_membership_id: run.membershipId,
    p_membership_updated_at: run.membershipUpdatedAt,
    p_workspace_scope: run.workspace,
    p_task: run.task,
    p_run_id: runId,
    p_verified_claims: claims,
  };
  return {
    companyId: run.companyId,
    runId,
    actorId: run.userId,
    check,
    readKey: (owner) =>
      resolveInteractiveJournalKey(
        transport,
        args,
        companyKeys,
        activity.signal,
        check,
        owner,
      ),
    request(call, signal, ciphertextAllowance) {
      return transport.rpc(
        call.operation,
        { ...args, ...call.args },
        call.operation === "read" ? call.args.p_limit : 1,
        signal,
        check,
        ciphertextAllowance,
      );
    },
  };
}

function matches(
  row: AgentJournalReceipt,
  session: VerifiedBinding,
  expected: AgentJournalReference,
) {
  if (
    row.company_id !== session.companyId ||
    row.run_id !== session.runId ||
    (session.actorId !== undefined && row.actor_id !== session.actorId) ||
    row.sequence !== expected.sequence ||
    row.payload_id !== expected.payloadId ||
    row.purpose !== expected.purpose
  ) {
    return false;
  }
  // T55 derives the actor from the run. Require its receipts to agree.
  session.actorId ??= row.actor_id;
  return true;
}

function encryptionContext(
  session: VerifiedBinding,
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
  session: VerifiedBinding,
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
  ...options
}: KeyOptions & { env: NodeJS.ProcessEnv }) {
  const transport = createJournalTransport(env);
  if (!transport) return null;
  return createJournalOperations(
    options,
    (input: AgentJournalSession, activity) =>
      resolveSession(input, transport, options.companyKeys, activity),
  );
}

export function createJournalOperations<Binding>(
  {
    companyKeys,
    readWrappedCompanyKey,
    timeoutMs = deadlineLimitMs,
  }: KeyOptions,
  resolve: (input: Binding, activity: Activity) => Promise<VerifiedBinding>,
) {
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > deadlineLimitMs
  ) {
    return null;
  }

  async function run<Result>(
    cancellation: AbortSignal,
    work: (
      activity: Activity,
      discardOnFailure: (discard: () => void) => void,
    ) => Promise<{ session: VerifiedBinding; result: Result }>,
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

    let discard: (() => void) | undefined;
    let onAbort: (() => void) | undefined;
    try {
      let completed: { session: VerifiedBinding; result: Result };
      try {
        const interrupted = new Promise<never>((_, reject) => {
          onAbort = () => reject(new AgentJournalError("cancelled"));
          signal.addEventListener("abort", onAbort, { once: true });
        });
        const pending = work({ signal, check }, (clear) => {
          discard = clear;
        });
        completed = await Promise.race([interrupted, pending]);
      } finally {
        clearTimeout(timer);
        if (onAbort) signal.removeEventListener("abort", onAbort);
      }

      // Recheck authority and timing after both operation and shared cleanup.
      completed.session.check();
      return completed.result;
    } catch (error) {
      discard?.();
      if (timeout.signal.aborted || performance.now() >= deadline) {
        throw new AgentJournalError("timeout");
      }
      if (cancellation.aborted) throw new AgentJournalError("cancelled");
      if (error instanceof AgentJournalDenied)
        throw new AgentJournalError("denied");
      if (
        error instanceof AgentJournalError &&
        (error.code === "invalid" || error.code === "cancelled")
      ) {
        throw new AgentJournalError(error.code);
      }
      throw new AgentJournalError("unavailable");
    }
  }

  async function readAfter(
    session: VerifiedBinding,
    sequence: number,
    limit: number,
    activity: Activity,
    ciphertextAllowance?: number,
  ) {
    session.check();
    const reply = await session.request(
      {
        operation: "read",
        args: { p_after_sequence: sequence, p_limit: limit },
      },
      activity.signal,
      ciphertextAllowance,
    );
    session.check();
    return reply;
  }

  async function readManifest(
    session: VerifiedBinding,
    after: number,
    through: number | null,
    limit: number,
    activity: Activity,
  ) {
    session.check();
    const { rows } = await session.request(
      {
        operation: "manifest",
        args: {
          p_after_sequence: after,
          p_through_sequence: through,
          p_limit: limit,
        },
      },
      activity.signal,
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

  async function checkGrant(session: VerifiedBinding, activity: Activity) {
    // No later sequence can exist. Check authority without fetching content.
    const { rows } = await readAfter(session, maxSequence, 1, activity);
    if (rows.length !== 0) throw new Error();
  }

  async function readExact(
    session: VerifiedBinding,
    expected: readonly AgentJournalReference[],
    activity: Activity,
    ciphertextAllowance?: number,
  ) {
    const { rows, bodyBytes } = await readAfter(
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
    session: VerifiedBinding,
    activity: Activity,
    work: (key: Buffer) => Result,
    owner?: RunInvocationOwnership,
  ) {
    session.check();
    const { companyId } = session;
    const wrapped = await (readWrappedCompanyKey
      ? readWrappedCompanyKey(companyId, activity.signal)
      : session.readKey?.(owner));
    if (wrapped === undefined) throw new Error();
    session.check();
    if (session.verifyKeyAccess) {
      await session.verifyKeyAccess();
      session.check();
    }
    const key = companyKeys.unwrapCompanyKey(companyId, wrapped);
    try {
      return work(key);
    } finally {
      key.fill(0);
    }
  }

  function readPrepared(input: PreparedAgentEvent, session: VerifiedBinding) {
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
    session: VerifiedBinding,
    event: PreparedAgentEvent,
    activity: Activity,
  ) {
    if (session.confirmDescriptor) {
      await session.confirmDescriptor(event);
      session.check();
    }
    const { rows } = await readExact(session, [event], activity);
    const { envelope, ...receipt } = rows[0];
    if (!sameEnvelope(envelope, event.envelope)) throw new Error();
    return receipt;
  }

  async function recoverBound(
    session: VerifiedBinding,
    activity: Activity,
    reservedCiphertextChars?: number,
    expectedHead?: number,
  ) {
    let remainingCiphertextChars =
      maxRecoveryCiphertextChars - (reservedCiphertextChars ?? 0);
    let page = await readManifest(
      session,
      0,
      expectedHead ?? null,
      maxPageSize,
      activity,
    );
    const head = page.through_sequence;
    if (reservedCiphertextChars !== undefined && head >= maxRecoveryEvents) {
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
        session,
        page.next_after_sequence,
        head,
        maxPageSize,
        activity,
      );
    }

    const final = await readManifest(session, head, head, 1, activity);
    session.check();
    return {
      committedLastSequence: head,
      runStatus: final.run_status,
      references,
    };
  }

  return {
    prepare(
      input: Binding,
      event: { sequence: number; purpose: AgentJournalReference["purpose"] },
      plaintext: Uint8Array,
      signal: AbortSignal,
      owner?: RunInvocationOwnership,
    ): Promise<PreparedAgentEvent> {
      return run(signal, async (activity) => {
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
        let session: VerifiedBinding;
        let prepared: PreparedAgentEvent;
        try {
          activity.signal.addEventListener("abort", clear, { once: true });
          framed.writeUInt32BE(parsed.data.sequence, 0);
          framed.set(plaintext, sequenceBytes);
          session = await resolve(input, activity);
          await checkGrant(session, activity);
          const ref = { ...parsed.data, payloadId: randomUUID() };
          const context = encryptionContext(session, ref);
          const envelope = await withKey(
            session,
            activity,
            (key) => sealAgentPayload(key, context, framed),
            parsed.data.sequence === 1 ? owner : undefined,
          );
          await checkGrant(session, activity);
          const { companyId, runId } = context;
          prepared = { ...ref, companyId, runId, envelope };
        } finally {
          clear();
          activity.signal.removeEventListener("abort", clear);
        }
        session.check();
        return { session, result: prepared };
      });
    },

    append(
      input: Binding,
      prepared: PreparedAgentEvent,
      signal: AbortSignal,
    ): Promise<AgentJournalReceipt> {
      return run(signal, async (activity) => {
        const snapshot = preparedSchema.parse(prepared);
        const session = await resolve(input, activity);
        const event = readPrepared(snapshot, session);
        await checkGrant(session, activity);
        await withKey(session, activity, (key) => {
          openEvent(key, session, event, event.envelope).fill(0);
        });
        session.check();
        const { committedHead } = session;
        if (committedHead !== undefined) {
          if (event.sequence <= committedHead) {
            // Prove this exact seal already occupies the space it would use.
            await confirm(session, event, activity);
          } else {
            if (event.sequence !== committedHead + 1) throw new Error();
            await recoverBound(
              session,
              activity,
              event.envelope.ciphertext.length,
              committedHead,
            );
            // T55 rejects a competing append to this next sequence.
          }
          session.check();
        }
        const { rows } = await session.request(
          {
            operation: "append",
            args: {
              p_sequence: event.sequence,
              p_payload_id: event.payloadId,
              p_purpose: event.purpose,
              p_envelope: event.envelope,
            },
          },
          activity.signal,
        );
        session.check();
        if (rows.length !== 1) throw new Error();
        const proposed = receiptSchema.parse(rows[0]);
        if (!matches(proposed, session, event)) throw new Error();
        const committed = await confirm(session, event, activity);
        if (proposed.created_at !== committed.created_at) throw new Error();
        session.check();
        return { session, result: committed };
      });
    },

    confirm(
      input: Binding,
      prepared: PreparedAgentEvent,
      signal: AbortSignal,
    ): Promise<AgentJournalReceipt> {
      return run(signal, async (activity) => {
        const snapshot = preparedSchema.parse(prepared);
        const session = await resolve(input, activity);
        const event = readPrepared(snapshot, session);
        const receipt = await confirm(session, event, activity);
        await withKey(session, activity, (key) => {
          openEvent(key, session, event, event.envelope).fill(0);
        });
        await checkGrant(session, activity);
        session.check();
        return { session, result: receipt };
      });
    },

    recover(input: Binding, signal: AbortSignal, nextPlaintextBytes?: number) {
      return run(signal, async (activity) => {
        let reservedCiphertextChars: number | undefined;
        if (nextPlaintextBytes !== undefined) {
          if (
            !Number.isInteger(nextPlaintextBytes) ||
            nextPlaintextBytes < 0 ||
            nextPlaintextBytes > maxPlaintextBytes
          ) {
            throw new AgentJournalError("invalid");
          }
          // The prospective event also carries the authenticated sequence prefix.
          reservedCiphertextChars = Math.ceil(
            ((nextPlaintextBytes + sequenceBytes) * 4) / 3,
          );
        }
        const session = await resolve(input, activity);
        const result = await recoverBound(
          session,
          activity,
          reservedCiphertextChars,
        );
        return { session, result };
      });
    },

    /** Check a recovered head and read its status without reopening events. */
    readRecoveryStatus(
      input: Binding,
      committedLastSequence: number,
      signal: AbortSignal,
    ) {
      return run(signal, async (activity) => {
        const session = await resolve(input, activity);
        const page = await readManifest(
          session,
          committedLastSequence,
          committedLastSequence,
          1,
          activity,
        );
        return { session, result: page.run_status };
      });
    },

    read(
      input: Binding,
      references: readonly AgentJournalReference[],
      signal: AbortSignal,
    ): Promise<OpenedAgentEvent[]> {
      return run(signal, async (activity, discardOnFailure) => {
        const expected = pageSchema.parse(references);
        const first = expected[0].sequence;
        const ids = new Set(expected.map(({ payloadId }) => payloadId));
        if (
          expected.some((ref, index) => ref.sequence !== first + index) ||
          ids.size !== expected.length
        ) {
          throw new AgentJournalError("invalid");
        }
        const session = await resolve(input, activity);
        const { rows } = await readExact(session, expected, activity);
        const opened: OpenedAgentEvent[] = [];
        const clear = () => {
          for (const event of opened) event.plaintext.fill(0);
        };
        discardOnFailure(clear);
        try {
          activity.signal.addEventListener("abort", clear, { once: true });
          await withKey(session, activity, (key) => {
            for (const [index, { envelope, ...receipt }] of rows.entries()) {
              session.check();
              const framed = openEvent(key, session, expected[index], envelope);
              framed.fill(0, 0, sequenceBytes);
              const plaintext = framed.subarray(sequenceBytes);
              opened.push({ receipt, plaintext });
            }
          });
          await checkGrant(session, activity);
          session.check();
          return { session, result: opened };
        } catch (error) {
          clear();
          throw error;
        } finally {
          activity.signal.removeEventListener("abort", clear);
        }
      });
    },
  };
}
