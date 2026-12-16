import {
  civilDateSchema,
  parseAgentToolCall,
  type AgentRunGrant,
} from "@opencharter/core";
import { z } from "zod";
import {
  claimsSchema,
  sessionSchema,
  type AgentJournalSession,
} from "../../journal/schema.ts";
import {
  AccessDenied,
  createComplianceTransport,
  readClaims,
} from "./transport.ts";

const deadlineMs = 10_000;
const maxFacts = 24;
const pageSize = 8;
const id = z.guid().refine((value) => value === value.toLowerCase());
const revision = z.int().min(1).max(2_147_483_647);
const status = z.enum(["open", "completed"]);

const selectionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("list"), status: status.optional() }),
  z.strictObject({
    kind: z.literal("exact"),
    obligationId: id,
    revision,
    status,
  }),
]);
export type ComplianceSelection = z.infer<typeof selectionSchema>;

function manualText(limit: number) {
  return z
    .string()
    .refine(
      (value) =>
        value.length <= limit * 2 &&
        [...value].length <= limit &&
        /\S/u.test(value) &&
        !/[\p{Cc}\u2028\u2029\uD800-\uDFFF]/u.test(value),
    );
}

const rowSchema = z.strictObject({
  id,
  company_id: id,
  revision,
  title: manualText(200),
  due_on: civilDateSchema,
  status,
  source_type: z.literal("manual"),
  rule_reference: manualText(200),
  source_citation: manualText(1000),
  last_reviewed_on: civilDateSchema,
});
const rowsSchema = z.array(rowSchema).max(pageSize);
const runReceipt = z.tuple([
  z.strictObject({
    run_id: id,
    workspace_scope: z.literal("compliance"),
    task: z.enum(["compliance_obligations", "compliance_close"]),
    status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
    created_at: z.iso.datetime({ offset: true }),
  }),
]);

function toFact(row: z.infer<typeof rowSchema>) {
  return {
    obligationId: row.id,
    revision: row.revision,
    dueOn: row.due_on,
    status: row.status,
    source: {
      kind: "untrusted_record_text" as const,
      title: row.title,
      ruleReference: row.rule_reference,
      sourceCitation: row.source_citation,
      lastReviewedOn: row.last_reviewed_on,
    },
    citation: {
      kind: "manual_obligation" as const,
      companyId: row.company_id,
      obligationId: row.id,
      revision: row.revision,
    },
  };
}

export type ManualObligationFact = ReturnType<typeof toFact>;
export type ComplianceReadResult =
  | {
      kind: "verified";
      coverage: "complete" | "partial";
      facts: readonly ManualObligationFact[];
    }
  | {
      kind: "gap";
      reason:
        | "denied"
        | "missing_or_changed"
        | "unavailable"
        | "cancelled"
        | "timeout";
    };

type ComplianceReadInput = {
  session: AgentJournalSession;
  originalSessionId: string;
  grant: AgentRunGrant;
  selection: ComplianceSelection;
  signal: AbortSignal;
};

export function createComplianceReader(env: NodeJS.ProcessEnv) {
  const transport = createComplianceTransport(env);
  if (!transport) return null;
  const client = transport;

  return {
    async read(input: ComplianceReadInput): Promise<ComplianceReadResult> {
      const deadline = performance.now() + deadlineMs;
      const signal = AbortSignal.any([
        input.signal,
        AbortSignal.timeout(deadlineMs),
      ]);
      try {
        signal.throwIfAborted();
        const { run, runId, accessToken } = sessionSchema.parse(input.session);
        const { grant } = input;
        if (
          run.kind !== "interactive" ||
          run.workspace !== "compliance" ||
          (run.task !== "compliance_obligations" &&
            run.task !== "compliance_close") ||
          !parseAgentToolCall(grant, { tool: "read_obligations", input: {} }) ||
          grant.kind !== run.kind ||
          grant.task !== run.task ||
          grant.workspace !== run.workspace ||
          grant.companyId !== run.companyId ||
          grant.userId !== run.userId ||
          grant.membershipId !== run.membershipId ||
          grant.membershipUpdatedAt !== run.membershipUpdatedAt
        ) {
          throw new AccessDenied();
        }
        const selection = selectionSchema.parse(input.selection);
        if (
          run.task === "compliance_close" &&
          (selection.kind !== "exact" || selection.status !== "open")
        ) {
          throw new AccessDenied();
        }

        const claims = claimsSchema.safeParse(readClaims(accessToken));
        if (
          !claims.success ||
          claims.data.sub !== run.userId ||
          claims.data.session_id !== input.originalSessionId
        ) {
          throw new AccessDenied();
        }
        const expiry = claims.data.exp * 1000;
        const check = () => {
          signal.throwIfAborted();
          if (performance.now() >= deadline) throw new Error();
          if (expiry <= Date.now()) throw new AccessDenied();
        };
        const args = {
          p_company_id: run.companyId,
          p_actor_id: run.userId,
          p_membership_id: run.membershipId,
          p_membership_updated_at: run.membershipUpdatedAt,
          p_workspace_scope: run.workspace,
          p_task: run.task,
          p_run_id: runId,
        };
        const checkRun = async () => {
          check();
          const { data } = await client.readRun(accessToken, args, signal);
          const [receipt] = runReceipt.parse(data);
          if (
            receipt.run_id !== runId ||
            receipt.task !== run.task ||
            (receipt.status !== "queued" && receipt.status !== "running")
          ) {
            throw new AccessDenied();
          }
        };

        const query = new URLSearchParams({
          select: Object.keys(rowSchema.shape).join(","),
          company_id: `eq.${run.companyId}`,
          source_type: "eq.manual",
          order: "due_on.asc,id.asc",
        });
        if (selection.status) query.set("status", `eq.${selection.status}`);
        if (selection.kind === "exact") {
          query.set("id", `eq.${selection.obligationId}`);
          query.set("revision", `eq.${selection.revision}`);
        }

        const maximum = selection.kind === "exact" ? 1 : maxFacts;
        const readSelection = async () => {
          const rows: z.infer<typeof rowsSchema> = [];
          const ids = new Set<string>();
          let total: number | undefined;
          let previousKey = "";
          while (rows.length < Math.min(total ?? maximum, maximum)) {
            check();
            const offset = rows.length;
            const limit = Math.min(pageSize, maximum - offset);
            query.set("limit", String(limit));
            query.set("offset", String(offset));
            const response = await client.readPage(accessToken, query, signal);
            const page = rowsSchema.parse(response.data);
            const count = Number(
              /\/(0|[1-9]\d*)(?![\s\S])/u.exec(response.range ?? "")?.[1],
            );
            const expectedRange = page.length
              ? `${offset}-${offset + page.length - 1}/${count}`
              : `*/${count}`;
            if (
              !Number.isSafeInteger(count) ||
              response.range !== expectedRange ||
              response.status !== (page.length < count ? 206 : 200) ||
              (total !== undefined && count !== total) ||
              (selection.kind === "exact" && count > 1) ||
              page.length > limit ||
              offset + page.length > count ||
              (page.length === 0 && count !== 0)
            ) {
              throw new Error();
            }

            total = count;
            for (const row of page) {
              const key = `${row.due_on}/${row.id}`;
              if (
                key <= previousKey ||
                ids.has(row.id) ||
                row.company_id !== run.companyId ||
                (selection.status && selection.status !== row.status) ||
                (selection.kind === "exact" &&
                  (selection.obligationId !== row.id ||
                    selection.revision !== row.revision))
              ) {
                throw new Error();
              }
              previousKey = key;
              ids.add(row.id);
              rows.push(row);
            }
          }
          return { rows, total };
        };

        check();
        await client.verifyUser(accessToken, run.userId, signal);
        await checkRun();
        const snapshot = await readSelection();
        const confirmed = await readSelection();
        const same = JSON.stringify(snapshot) === JSON.stringify(confirmed);
        const facts = snapshot.rows.map(toFact);
        await checkRun();
        check();

        if (!same || (selection.kind === "exact" && facts.length !== 1)) {
          return { kind: "gap", reason: "missing_or_changed" };
        }
        return {
          kind: "verified",
          coverage: (snapshot.total ?? 0) > maximum ? "partial" : "complete",
          facts,
        };
      } catch (error) {
        const reason = input.signal.aborted
          ? "cancelled"
          : signal.aborted || performance.now() >= deadline
            ? "timeout"
            : error instanceof AccessDenied
              ? "denied"
              : "unavailable";
        return { kind: "gap", reason };
      }
    },
  };
}
