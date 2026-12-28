import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { TextDecoder } from "node:util";
import { z } from "zod";
import { openSyntheticGuestConnection } from "./signing-pg-transaction.ts";
import type { SyntheticGuestConnection } from "./signing-pg-transaction.ts";

const transactionMs = 5_000;
const statementMs = 2_000;
const rollbackMs = 100;
const comparisonMs = 500;
const sessionMs = 15 * 60 * 1_000;
const maxFrameBytes = 768;
const maxTextBytes = 4 * Math.ceil(maxFrameBytes / 3);
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const id = z
  .string()
  .length(36)
  .regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const time = z.int().nonnegative();
const verifier = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const scope = z.strictObject({
  companyId: id,
  envelopeId: id,
  reviewRevisionId: id,
  assignmentId: id,
  purpose: z.enum(["sign", "view", "final-confirmation"]),
  attemptId: id.nullable(),
});
const expectation = {
  scope,
  challengeId: id,
  keyVersion: z.int().positive(),
  expiresAt: time,
};
const request = z.strictObject({
  ...expectation,
  operationDeadlineAt: time,
});
const preparedReply = z.strictObject({
  ...expectation,
  operationId: id,
  continuation: id,
  invitationVerifier: verifier,
  verifier,
  checkedAt: time,
  deadlineAt: time,
  sessionDeadlineAt: time,
});
const comparison = z.discriminatedUnion("verdict", [
  z.strictObject({ verdict: z.literal("unequal") }),
  z.strictObject({
    verdict: z.literal("equal"),
    session: z.strictObject({
      id,
      expiresAt: time,
      verifier,
    }),
  }),
  z.strictObject({ verdict: z.literal("rejected") }),
]);
const finishReply = z.strictObject({
  operationId: id,
  outcome: z.enum(["metered_denial", "session_created"]),
});

type Prepared = z.output<typeof preparedReply>;
type Outcome = z.output<typeof finishReply>["outcome"];
type LockedChallenge = Readonly<{
  scope: Readonly<Prepared["scope"]>;
  challengeId: string;
  keyVersion: number;
  expiresAt: number;
  invitationVerifier: string;
  verifier: string;
  checkedAt: number;
  sessionDeadlineAt: number;
}>;
type CompareGuestCode = (
  challenge: LockedChallenge,
) => z.input<typeof comparison>;

type TransactionResult =
  | Readonly<{ status: "committed"; outcome: Outcome }>
  | Readonly<{ status: "rolled_back" | "refused" | "commit_unknown" }>;

function readFrame(value: string | undefined): unknown {
  if (!value || value.length > maxTextBytes) return undefined;
  const bytes = Buffer.from(value, "base64");
  try {
    if (bytes.length > maxFrameBytes || bytes.toString("base64") !== value) {
      return undefined;
    }
    const text = decoder.decode(bytes);
    const parsed: unknown = JSON.parse(text);
    return JSON.stringify(parsed) === text ? parsed : undefined;
  } finally {
    bytes.fill(0);
  }
}

function bindFrame(value: object): Buffer {
  const frame = Buffer.from(JSON.stringify(value), "utf8");
  if (frame.length > maxFrameBytes) {
    frame.fill(0);
    throw new Error("Guest transaction frame limit exceeded");
  }
  return frame;
}

/**
 * Construct one private worker operation. The worker keeps its exact request
 * scope and the operation ID for the separately qualified receipt path.
 */
export function createGuestCodeTransaction(
  input: unknown,
  compare: CompareGuestCode,
) {
  try {
    const checked = request.safeParse(input);
    if (!checked.success || typeof compare !== "function") return undefined;
    const { operationDeadlineAt, ...expected } = checked.data;
    if (
      (expected.scope.purpose === "final-confirmation") !==
      (expected.scope.attemptId !== null)
    ) {
      return undefined;
    }

    const operationId = randomUUID();
    let consumed = false;

    async function run(
      connection: SyntheticGuestConnection,
      signal?: AbortSignal,
    ): Promise<TransactionResult> {
      if (consumed) return { status: "refused" };
      consumed = true;

      const opened = openSyntheticGuestConnection(connection);
      if (!opened) return { status: "refused" };
      const db = opened;

      const start = performance.now();
      const hardDeadline = start + transactionMs;
      const workDeadline = Math.min(
        hardDeadline - rollbackMs,
        start + Math.min(operationDeadlineAt, expected.expiresAt) - Date.now(),
      );
      let beginDispatched = false;
      let commitDispatched = false;

      function statementDeadline() {
        return Math.min(workDeadline, performance.now() + statementMs);
      }

      async function invoke(
        command: "prepare" | "finish",
        value: object,
        deadline = statementDeadline(),
        dispatchDeadline?: number,
      ) {
        const bind = bindFrame(value);
        try {
          const result = await db.run(command, deadline, {
            signal,
            bind,
            dispatchDeadline,
          });
          if (result && typeof result !== "string") {
            return {
              value: readFrame(result.text),
              receivedAt: result.receivedAt,
            };
          }
        } finally {
          bind.fill(0);
        }
      }

      async function execute(): Promise<TransactionResult | undefined> {
        if (!(await db.start(statementDeadline(), signal))) return undefined;
        const begin = await db.run("begin", statementDeadline(), {
          signal,
          onDispatch: () => {
            beginDispatched = true;
          },
        });
        if (
          begin !== "BEGIN" ||
          !(await db.admitTransaction(statementDeadline(), signal))
        ) {
          return undefined;
        }

        const reply = await invoke("prepare", { ...expected, operationId });
        if (!reply) return undefined;
        const { value, receivedAt } = reply;
        const prepared = preparedReply.safeParse(value);
        if (!prepared.success) return undefined;

        const locked = prepared.data;
        if (
          locked.operationId !== operationId ||
          locked.challengeId !== expected.challengeId ||
          locked.keyVersion !== expected.keyVersion ||
          locked.expiresAt !== expected.expiresAt ||
          JSON.stringify(locked.scope) !== JSON.stringify(expected.scope) ||
          locked.checkedAt >= locked.deadlineAt ||
          locked.deadlineAt > locked.expiresAt ||
          locked.checkedAt >= locked.sessionDeadlineAt
        ) {
          return undefined;
        }

        const credentialDeadline = Math.min(
          workDeadline,
          receivedAt + locked.deadlineAt - locked.checkedAt,
          performance.now() + locked.deadlineAt - Date.now(),
        );
        const compareDeadline = Math.min(
          credentialDeadline,
          receivedAt + comparisonMs,
        );
        if (signal?.aborted || performance.now() >= compareDeadline) {
          return undefined;
        }

        const decision = comparison.safeParse(
          compare(
            Object.freeze({
              scope: Object.freeze(locked.scope),
              challengeId: locked.challengeId,
              keyVersion: locked.keyVersion,
              expiresAt: locked.expiresAt,
              invitationVerifier: locked.invitationVerifier,
              verifier: locked.verifier,
              checkedAt: locked.checkedAt,
              sessionDeadlineAt: locked.sessionDeadlineAt,
            }),
          ),
        );
        if (
          !decision.success ||
          decision.data.verdict === "rejected" ||
          signal?.aborted ||
          performance.now() >= compareDeadline
        ) {
          return undefined;
        }

        const verdict = decision.data;
        if (
          verdict.verdict === "equal" &&
          (verdict.session.expiresAt <= locked.checkedAt ||
            verdict.session.expiresAt >
              Math.min(locked.checkedAt + sessionMs, locked.sessionDeadlineAt))
        ) {
          return undefined;
        }

        const finished = await invoke(
          "finish",
          { operationId, continuation: locked.continuation, ...verdict },
          Math.min(statementDeadline(), credentialDeadline),
          compareDeadline,
        );
        const finish = finishReply.safeParse(finished?.value);
        const expectedOutcome =
          verdict.verdict === "equal" ? "session_created" : "metered_denial";
        if (
          !finish.success ||
          finish.data.operationId !== operationId ||
          finish.data.outcome !== expectedOutcome
        ) {
          return undefined;
        }

        const tag = await db.run(
          "commit",
          Math.min(statementDeadline(), credentialDeadline),
          {
            signal,
            onDispatch: () => {
              commitDispatched = true;
            },
          },
        );
        if (
          tag === "COMMIT" &&
          !signal?.aborted &&
          performance.now() < credentialDeadline
        ) {
          return { status: "committed", outcome: expectedOutcome };
        }
        if (tag === "ROLLBACK") return { status: "rolled_back" };
      }

      try {
        try {
          const result = await execute();
          if (result?.status === "committed" && signal?.aborted) {
            return { status: "commit_unknown" };
          }
          if (result) return result;
        } catch {
          // Includes malformed frames, driver failures and local comparison
          // failures. No raw cause crosses this boundary.
        }
        if (commitDispatched) return { status: "commit_unknown" };
        if (beginDispatched && db.canRollback()) {
          const tag = await db.run(
            "rollback",
            Math.min(hardDeadline, performance.now() + rollbackMs),
          );
          if (tag === "ROLLBACK") return { status: "rolled_back" };
        }
        return { status: "refused" };
      } finally {
        db.close();
      }
    }

    return { operationId, run };
  } catch {
    return undefined;
  }
}
