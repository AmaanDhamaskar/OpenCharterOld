import {
  civilDateSchema,
  getEquityPermissions,
  parseAgentToolCall,
  type AgentRunGrant,
} from "@opencharter/core";
import {
  EquityLedgerReadError,
  type readBoundEquityLedgerSnapshot,
} from "@opencharter/core/server/equity-ledger";
import { buildCapTable } from "@opencharter/equity/server";
import { z } from "zod";
import { citeLedger, selectShares } from "./evidence.ts";

type BoundRead = Parameters<
  Parameters<typeof readBoundEquityLedgerSnapshot>[2]
>[0];
type LedgerScope = Readonly<
  Pick<
    AgentRunGrant,
    "companyId" | "userId" | "membershipId" | "membershipUpdatedAt"
  > & { revision: string; asOf: string }
>;

type VerifiedLedger = Pick<BoundRead, "selection" | "snapshot"> & {
  readonly complete: boolean;
  readonly asOf: string;
};

// Supply a trusted adapter backed by the caller-scoped bound Equity reader.
export type ReadLedger = (
  scope: LedgerScope,
  signal?: AbortSignal,
) => Promise<VerifiedLedger>;

const subjectId = z.string().min(1).max(256);
const trustedSelection = z.strictObject({
  revision: z
    .string()
    .regex(/^(?:0|[1-9][0-9]{0,18})$/u)
    .refine(
      (revision) => revision.length < 19 || revision <= "9223372036854775807",
    ),
  asOf: civilDateSchema,
  question: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("outstanding") }),
    z.strictObject({ kind: z.literal("fully_diluted") }),
    z.strictObject({ kind: z.literal("holder"), id: subjectId }),
    z.strictObject({ kind: z.literal("class"), id: subjectId }),
  ]),
});

export type LedgerSelection = z.infer<typeof trustedSelection>;
export type LedgerSnapshot = VerifiedLedger["snapshot"];

function sameMembershipVersion(stored: string, expected: string) {
  // The Core reader preserves the Data API spelling. T02 pads to six digits.
  const parts =
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u.exec(
      stored,
    );
  return (
    parts !== null &&
    `${parts[1]}.${(parts[2] ?? "").padEnd(6, "0")}Z` === expected
  );
}

export async function answerLedger(
  grant: AgentRunGrant,
  call: unknown,
  selection: LedgerSelection,
  read: ReadLedger,
  signal?: AbortSignal,
) {
  const requested = parseAgentToolCall(grant, call);
  if (requested?.tool !== "read_cap_table") {
    return { status: "denied" } as const;
  }

  const selected = trustedSelection.safeParse(selection);
  if (!selected.success) {
    return { status: "incomplete", reason: "invalid_selection" } as const;
  }
  const { revision, question } = selected.data;
  const asOf = requested.input.asOf ?? selected.data.asOf;
  const { companyId, userId, membershipId, membershipUpdatedAt } = grant;
  const scope = Object.freeze({
    companyId,
    userId,
    membershipId,
    membershipUpdatedAt,
    revision,
    asOf,
  });

  try {
    signal?.throwIfAborted();
    const verified = await read(scope, signal);
    const { selection: bound, snapshot, complete, asOf: cutoff } = verified;
    signal?.throwIfAborted();
    if (
      bound.companyId !== companyId ||
      bound.userId !== userId ||
      bound.membershipId !== membershipId ||
      !sameMembershipVersion(bound.membershipUpdatedAt, membershipUpdatedAt) ||
      !getEquityPermissions({
        role: bound.role,
        workspace_scopes: [...bound.workspaceScopes],
      }).canReadLedger ||
      snapshot.companyId !== companyId ||
      snapshot.objects.some(({ company_id }) => company_id !== companyId)
    ) {
      return { status: "denied" } as const;
    }
    if (bound.revision !== revision || snapshot.revision !== revision) {
      return { status: "incomplete", reason: "changed_revision" } as const;
    }
    if (
      complete !== true ||
      cutoff !== asOf ||
      snapshot.objects.length === 0 ||
      snapshot.objects.length > 5_000 ||
      snapshot.objects.at(-1)?.ledger_revision !== revision
    ) {
      return { status: "incomplete", reason: "unverified_read" } as const;
    }
    const records = snapshot.objects.map(({ payload }) => payload);
    const calculated = buildCapTable(
      records,
      asOf,
      "include-available-reserves",
    );
    if (!calculated.ok || calculated.value.issuerAuthorization === null) {
      return { status: "incomplete", reason: "invalid_ledger" } as const;
    }
    const answer = selectShares(calculated.value, question);
    const citations =
      answer && citeLedger(snapshot, asOf, records, question, answer);
    if (!answer || !citations) {
      return { status: "incomplete", reason: "insufficient_evidence" } as const;
    }
    return {
      status: "answered",
      question,
      value: answer.value,
      evidence: { companyId, revision, asOf, lines: citations },
      ...(answer.label === undefined
        ? {}
        : { presentation: { trust: "untrusted", subjectLabel: answer.label } }),
    } as const;
  } catch (error) {
    if (error instanceof EquityLedgerReadError) {
      if (error.code === "forbidden" || error.code === "unauthenticated") {
        return { status: "denied" } as const;
      }
      if (error.code === "changed") {
        return { status: "incomplete", reason: "unverified_read" } as const;
      }
    }
    return { status: "incomplete", reason: "unavailable" } as const;
  }
}
