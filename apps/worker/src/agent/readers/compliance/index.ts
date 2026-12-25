import {
  civilDateSchema,
  parseAgentToolCall,
  type AgentRunGrant,
} from "@opencharter/core";
import { z } from "zod";
import type { AgentJournalSession } from "../../journal/schema.ts";
import { bindAgentReadSession } from "../run-session.ts";
import { AccessDenied, createComplianceTransport } from "./transport.ts";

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

/** Read an exact scoped selection after the caller has verified its authority. */
export async function readComplianceSelection(
  client: Pick<
    NonNullable<ReturnType<typeof createComplianceTransport>>,
    "readPage"
  >,
  { companyId, accessToken }: { companyId: string; accessToken: string },
  selected: ComplianceSelection,
  signal: AbortSignal,
  check: () => void,
  confirmAuthority: (signal: AbortSignal) => Promise<unknown>,
): Promise<ComplianceReadResult> {
  const selection = selectionSchema.parse(selected);
  const query = new URLSearchParams({
    select: Object.keys(rowSchema.shape).join(","),
    company_id: `eq.${companyId}`,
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
          row.company_id !== companyId ||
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

  const snapshot = await readSelection();
  const confirmed = await readSelection();
  const same = JSON.stringify(snapshot) === JSON.stringify(confirmed);
  const facts = snapshot.rows.map(toFact);
  await confirmAuthority(signal);
  check();

  if (!same || (selection.kind === "exact" && facts.length !== 1)) {
    return { kind: "gap", reason: "missing_or_changed" };
  }
  return {
    kind: "verified",
    coverage: (snapshot.total ?? 0) > maximum ? "partial" : "complete",
    facts,
  };
}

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
        const { grant } = input;
        if (
          !parseAgentToolCall(grant, { tool: "read_obligations", input: {} })
        ) {
          throw new AccessDenied();
        }
        const active = bindAgentReadSession(
          input.session,
          input.originalSessionId,
          grant,
          client,
        );
        const { run, accessToken } = active;
        const selection = selectionSchema.parse(input.selection);
        if (
          run.task === "compliance_close" &&
          (selection.kind !== "exact" || selection.status !== "open")
        ) {
          throw new AccessDenied();
        }

        const check = () => {
          active.checkExpiry(signal);
          if (performance.now() >= deadline) throw new Error();
        };

        check();
        await active.verifyUser(signal);
        await active.checkRun(signal);
        return await readComplianceSelection(
          client,
          { companyId: run.companyId, accessToken },
          selection,
          signal,
          check,
          active.checkRun,
        );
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
