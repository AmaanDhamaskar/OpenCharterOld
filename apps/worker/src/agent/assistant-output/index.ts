import type { AssistantOutputStore } from "@opencharter/agent";
import {
  agentWireLimits,
  encodeAgentFrame,
  encodeAgentRequest,
  matchesAgentBinding,
  parseAgentRequest,
  readAgentStream,
  type AgentWireRequest,
} from "@opencharter/core";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { isDeepStrictEqual, types } from "node:util";
import type { RunInvocationOwnership } from "../checkpoints/invoke.ts";
import type { createAgentInvocationGuard } from "../invocations/index.ts";
import type { RunStatus } from "../invocations/transport.ts";
import {
  AgentJournalError,
  type AgentJournalReference,
  type AgentJournalSession,
  type createAgentJournal,
} from "../journal/index.ts";
import { claimsSchema, sessionSchema } from "../journal/schema.ts";
import { readClaims } from "../readers/compliance/transport.ts";

type Journal = NonNullable<ReturnType<typeof createAgentJournal>>;
type Guard = NonNullable<ReturnType<typeof createAgentInvocationGuard>>;
type Address = Parameters<AssistantOutputStore["read"]>[0];
type Activity = {
  signal: AbortSignal;
  verify(): Promise<void>;
};

const purpose = "tool-result";
const marker = Buffer.from("opencharter.assistant-output.v1\n");
const deadlineMs = 10_000;
const maxInlineFrameBytes = 36_000;
const maxFrameBytes = agentWireLimits.frameBytes + 1;
const typedArrayPrototype: object = Object.getPrototypeOf(Uint8Array.prototype);

function invalid(): never {
  throw new AgentJournalError("invalid");
}

function digest(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function verifyFrame(
  request: AgentWireRequest,
  frame: Buffer,
  expectedDigest: string,
  signal: AbortSignal,
) {
  if (
    frame.length <= maxInlineFrameBytes ||
    frame.length > maxFrameBytes ||
    frame.indexOf(10) !== frame.length - 1 ||
    digest(frame) !== expectedDigest
  ) {
    invalid();
  }

  const accepted = encodeAgentFrame(request, 0, {
    type: "progress",
    step: "accepted",
  });
  if (!accepted) invalid();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(accepted);
      controller.enqueue(frame);
      controller.close();
    },
  });
  try {
    for await (const event of readAgentStream(stream, request, signal)) {
      // The reader releases the validated final only at EOF.
      if (event.type === "final") return;
    }
  } catch {
    if (signal.aborted) throw new AgentJournalError("cancelled");
    invalid();
  } finally {
    accepted.fill(0);
  }
  invalid();
}

/** Create one private store and exclusive adapter for a registered invocation. */
export function createAssistantOutputHistory({
  journal,
  guard,
  session: input,
  originalSessionId,
  registeredRequest,
}: {
  journal: Journal;
  guard: Guard;
  session: AgentJournalSession;
  originalSessionId: string;
  registeredRequest: AgentWireRequest;
}) {
  const parsed = sessionSchema.safeParse(input);
  if (!parsed.success || parsed.data.run.kind !== "interactive") invalid();
  const session: AgentJournalSession = { ...parsed.data, run: parsed.data.run };
  let decodedClaims: unknown;
  try {
    decodedClaims = readClaims(session.accessToken);
  } catch {
    throw new AgentJournalError("denied");
  }
  const claims = claimsSchema.safeParse(decodedClaims);
  if (
    !claims.success ||
    claims.data.sub !== session.run.userId ||
    claims.data.session_id !== originalSessionId
  ) {
    throw new AgentJournalError("denied");
  }

  const bytes = encodeAgentRequest(registeredRequest);
  if (!bytes) invalid();
  let request: AgentWireRequest;
  let header: Buffer;
  try {
    const decoded = parseAgentRequest(bytes);
    if (
      !decoded ||
      !matchesAgentBinding(
        { ...decoded.binding, run: session.run, runId: session.runId },
        decoded.binding,
      )
    ) {
      invalid();
    }
    // Include the registered command, which is absent from the wire frame.
    request = decoded;
    const identity = createHash("sha256")
      .update(originalSessionId)
      .update(JSON.stringify(request))
      .digest("hex");
    header = Buffer.concat([marker, Buffer.from(identity, "ascii")]);
  } finally {
    bytes.fill(0);
  }

  const expiresAt = claims.data.exp * 1_000;
  let owner: RunInvocationOwnership | undefined;
  function exclusive<Result>(
    binding: AgentJournalSession,
    signal: AbortSignal,
    work: (ownership: RunInvocationOwnership) => Promise<Result>,
    finish?: (result: Result) => RunStatus | undefined,
  ) {
    if (!isDeepStrictEqual(binding, session)) invalid();
    return guard.interactive(
      session,
      signal,
      async (ownership) => {
        if (owner) invalid();
        owner = ownership;
        try {
          return await work(ownership);
        } finally {
          owner = undefined;
        }
      },
      finish,
    );
  }

  async function run<Result>(
    address: Address,
    caller: AbortSignal,
    work: (activity: Activity) => Promise<Result>,
    discard?: (result: Result) => void,
  ) {
    const current = owner;
    if (!current) throw new AgentJournalError("denied");
    if (
      !isDeepStrictEqual(address.binding, request.binding) ||
      typeof address.digest !== "string" ||
      !/^[a-f0-9]{64}$/u.test(address.digest)
    ) {
      invalid();
    }

    const timeout = AbortSignal.timeout(deadlineMs);
    const deadline = performance.now() + deadlineMs;
    const signal = AbortSignal.any([caller, current.signal, timeout]);
    const check = () => {
      if (caller.aborted || current.signal.aborted || owner !== current) {
        throw new AgentJournalError("cancelled");
      }
      if (timeout.aborted || performance.now() >= deadline) {
        throw new AgentJournalError("timeout");
      }
      if (expiresAt <= Date.now()) {
        throw new AgentJournalError("denied");
      }
    };
    const verify = async () => {
      check();
      try {
        await current.verify(signal);
      } catch {
        check();
        throw new AgentJournalError("denied");
      }
      check();
    };
    await verify();
    const result = await work({ signal, verify });
    try {
      await verify();
      check();
      return result;
    } catch (error) {
      discard?.(result);
      throw error;
    }
  }

  async function withPlaintext<Result>(
    ref: AgentJournalReference,
    signal: AbortSignal,
    work: (plaintext: Buffer) => Promise<Result>,
  ) {
    const events = await journal.read(session, [ref], signal);
    try {
      return await work(events[0].plaintext);
    } finally {
      for (const { plaintext } of events) plaintext.fill(0);
    }
  }

  const outputStore: AssistantOutputStore = {
    async write(address, frame, caller) {
      if (!types.isUint8Array(frame)) invalid();
      const length: number = Reflect.get(
        typedArrayPrototype,
        "byteLength",
        frame,
      );
      if (
        types.isSharedArrayBuffer(
          Reflect.get(typedArrayPrototype, "buffer", frame),
        ) ||
        length <= maxInlineFrameBytes ||
        length > maxFrameBytes
      ) {
        invalid();
      }
      const record = Buffer.alloc(header.length + length);
      try {
        record.set(header);
        record.set(frame, header.length);
        const expected = address.digest;
        return await run(address, caller, async ({ signal, verify }) => {
          await verifyFrame(
            request,
            record.subarray(header.length),
            expected,
            signal,
          );
          const snapshot = await journal.recover(session, signal);
          let saved: AgentJournalReference | undefined;
          for (const ref of snapshot.references) {
            if (ref.purpose !== purpose) continue;
            const found = await withPlaintext(
              ref,
              signal,
              async (plaintext) => {
                if (!plaintext.subarray(0, marker.length).equals(marker)) {
                  return false;
                }
                if (saved || !plaintext.equals(record)) invalid();
                return true;
              },
            );
            if (found) saved = ref;
          }

          if (saved) {
            return { sequence: saved.sequence, payloadId: saved.payloadId };
          }
          const capacity = await journal.recover(
            session,
            signal,
            record.length,
          );
          if (!isDeepStrictEqual(capacity, snapshot)) invalid();
          const sequence = capacity.committedLastSequence + 1;
          const prepared = await journal.prepare(
            session,
            { sequence, purpose },
            record,
            signal,
          );
          await verify();

          try {
            // T17 confirms the same sealed record in an independent read.
            await journal.append(session, prepared, signal);
          } catch (error) {
            if (
              !(error instanceof AgentJournalError) ||
              error.code !== "unavailable"
            ) {
              throw error;
            }
            await verify();
            const recovered = await journal.recover(session, signal);
            const committed = recovered.references[sequence - 1];
            if (
              committed?.purpose === purpose &&
              committed.payloadId === prepared.payloadId
            ) {
              await journal.confirm(session, prepared, signal);
            } else if (isDeepStrictEqual(recovered, snapshot)) {
              await verify();
              await journal.append(session, prepared, signal);
            } else {
              throw error;
            }
          }

          return { sequence, payloadId: prepared.payloadId };
        });
      } finally {
        record.fill(0);
      }
    },

    read(address, { sequence, payloadId }, caller) {
      const expected = address.digest;
      return run(
        address,
        caller,
        async ({ signal }) => {
          const snapshot = await journal.recover(session, signal);
          const ref = snapshot.references[sequence - 1];
          if (
            ref?.sequence !== sequence ||
            ref.payloadId !== payloadId ||
            ref.purpose !== purpose
          ) {
            return undefined;
          }
          return withPlaintext(ref, signal, async (plaintext) => {
            if (!plaintext.subarray(0, header.length).equals(header)) invalid();
            const frame = plaintext.subarray(header.length);
            await verifyFrame(request, frame, expected, signal);
            return Buffer.from(frame);
          });
        },
        (frame) => frame?.fill(0),
      );
    },
  };

  return { exclusive, outputStore };
}
