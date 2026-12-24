import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { SweepAdapters } from "@opencharter/agent";
import {
  instrument,
  offTargetRowId,
  protectedRowId,
  rowId,
  scope,
  secondRowId,
  targetBatch,
} from "../../../../../packages/agent/src/sweeps/integrity/integrity.fixture.ts";
import { invocationDatabase } from "../invocations/fixture.ts";
import type {
  ComplianceSweepItem,
  EquitySweepItem,
  SweepPage,
} from "../invocations/sweep-facts-schema.ts";
import type { AgentJournalRow } from "../journal/schema.ts";
import {
  complianceFacts,
  encryptedReview,
  id,
} from "./detector-inputs.fixture.ts";
import { createWorkerSweepRunner } from "./index.ts";

const { companyId, userId, membershipId, membershipUpdatedAt } = scope;
const runId = id(41);
const jobId = id(42);
const revision = "a".repeat(64);
const claims = {
  role: "authenticated",
  sub: userId,
  is_anonymous: false,
  session_id: id(43),
};

function token(role: string) {
  return [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify({ role })).toString("base64url"),
    Buffer.alloc(32, 5).toString("base64url"),
  ].join(".");
}

function send(response: ServerResponse, body: unknown) {
  response
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify(body));
}

function equityItems(): EquitySweepItem[] {
  const { objects, postedEvidence } = targetBatch().ledger.snapshot;
  return objects.map((row, index) => {
    const evidence = postedEvidence[index - 2];
    const protectedSource = row.id === protectedRowId;
    return {
      row: { ...row, source: "native" },
      transaction: evidence
        ? {
            selected: row.id !== offTargetRowId,
            consent_linked: row.id === secondRowId,
            instrument_status: protectedSource ? "unavailable" : "current",
            suppress_instrument_finding: protectedSource,
            instrument: protectedSource
              ? null
              : row.id === secondRowId
                ? { document_id: id(60), document_version_id: id(61) }
                : evidence.instrument,
            review_available: row.id === rowId,
          }
        : null,
    };
  });
}

type Fact = Parameters<SweepAdapters["preview"]>[0];
type Material = keyof ReturnType<typeof encryptedReview>["receipts"];
type Args = {
  p_company_id: string;
  p_run_id: string;
  p_job_id: string;
  p_lease_token: string;
  p_invocation_id?: string;
  p_fence?: string;
  p_offset: number;
  p_expected_revision: string | null;
  p_limit: number;
  p_material: Material;
  p_fact: Fact;
  p_filing_id: string;
  p_after_sequence: number;
  p_through_sequence: number | null;
  p_sequence: number;
  p_payload_id: string;
  p_purpose: AgentJournalRow["purpose"];
  p_envelope: AgentJournalRow["envelope"];
};
type WriteMode = "commit" | "rollback" | "uncommitted" | "lost" | "revoke";
type FindingCall = { procedure: string; fact: Fact; filingId?: string };
type Filing = {
  company_id: string;
  run_id: string;
  job_id: string;
  attempt: number;
  filing_id: string;
  finding_id: string;
  version: number;
  workspace: string;
  fact_key: string;
  fact_version: Fact["fact_version"];
  severity: "medium" | "high";
};

export async function sweepWorkerFixture(workspace: "equity" | "compliance") {
  const equity = workspace === "equity";
  const kind = equity ? "record_integrity_sweep" : "compliance_sweep";
  const db = invocationDatabase(companyId, runId, claims);
  const claim = {
    company_id: companyId,
    run_id: runId,
    job_id: jobId,
    lease_token: randomUUID(),
    lease_expires_at: new Date(Date.now() + 90_000).toISOString(),
    attempt: 1,
    decision_id: null,
    kind,
  } as const;
  db.registerClaim(claim);

  const { companyKeys, receipts } = encryptedReview({ scope, instrument });
  const journalKey = Buffer.alloc(32, 4);
  const wrappedKey = companyKeys.wrapCompanyKey(companyId, journalKey);
  journalKey.fill(0);

  const compliance = complianceFacts(scope);
  const state = {
    enabled: true,
    oversize: false,
    disposition: "new" as "new" | "duplicate" | "dismissed",
    write: "commit" as WriteMode,
    wrongReceipt: false,
    items: (equity ? equityItems() : compliance.items) as (
      | EquitySweepItem
      | ComplianceSweepItem
    )[],
    targets: (equity
      ? [{ kind: "equity_posting", id: id(50) }]
      : compliance.targets) as SweepPage["targets"],
  };
  const rows: AgentJournalRow[] = [];
  const calls: FindingCall[] = [];
  const filings = new Map<string, Filing>();
  const facts: { offset: number; limit: number }[] = [];
  const reviews: Material[] = [];
  const publicKey = token("anon");
  const service = token("service_role");
  const sensitive = [service, publicKey, claim.lease_token];

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    if (
      request.method !== "POST" ||
      request.headers.authorization !== `Bearer ${service}` ||
      request.headers.apikey !== service ||
      request.headers.prefer !== "tx=commit"
    ) {
      response.writeHead(403).end();
      return;
    }
    const args = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Args;
    if (db.handle(request.url, args, response)) return;
    const procedure = request.url?.split("/").at(-1) ?? "";
    const isFinding = [
      "check_sweep_finding",
      "file_sweep_finding",
      "read_sweep_finding_receipt",
    ].includes(procedure);
    const owner = db.state.calls.at(-1);
    if (
      !state.enabled ||
      db.state.revoked ||
      owner?.operation !== "verify" ||
      args.p_company_id !== companyId ||
      args.p_run_id !== runId ||
      args.p_job_id !== jobId ||
      args.p_lease_token !== claim.lease_token ||
      (!isFinding &&
        (args.p_invocation_id !== owner.args.p_invocation_id ||
          args.p_fence !== owner.args.p_fence))
    ) {
      response.writeHead(403).end();
      return;
    }

    if (isFinding) {
      const preview = procedure === "check_sweep_finding";
      if (
        Object.keys(args).length !== (preview ? 5 : 6) ||
        args.p_fact.workspace !== workspace
      ) {
        response.writeHead(400).end();
        return;
      }
      const { p_fact: fact, p_filing_id: filingId } = args;
      calls.push({ procedure, fact, filingId });
      if (preview) {
        send(response, state.disposition);
      } else if (procedure === "read_sweep_finding_receipt") {
        const found = filings.get(filingId);
        const receipt =
          found && state.wrongReceipt ? { ...found, company_id: id(99) } : found;
        send(response, receipt ?? null);
      } else {
        const filing: Filing = {
          company_id: companyId,
          run_id: runId,
          job_id: jobId,
          attempt: claim.attempt,
          filing_id: filingId,
          finding_id: id(200 + filings.size),
          version: 1,
          workspace,
          fact_key: fact.fact_key,
          fact_version: fact.fact_version,
          severity:
            ("deadline_state" in fact && fact.deadline_state === "overdue") ||
            fact.kind === "instrument_term_mismatch"
              ? "high"
              : "medium",
        };
        if (!["rollback", "uncommitted"].includes(state.write))
          filings.set(filingId, filing);
        if (state.write === "rollback")
          response.setHeader("Preference-Applied", "tx=rollback");
        if (state.write === "revoke") db.state.revoked = true;
        if (state.write === "lost") response.destroy();
        else send(response, filing);
      }
      return;
    }

    switch (procedure) {
      case "read_sweep_facts": {
        const { p_offset: offset, p_limit: limit } = args;
        facts.push({ offset, limit });
        if (state.oversize) {
          response
            .writeHead(500, { "Content-Type": "application/json" })
            .end(
              JSON.stringify({
                code: "54000",
                details: null,
                hint: null,
                message: "Sweep fact limit exceeded",
              }),
            );
          return;
        }
        const end = offset + limit;
        send(response, {
          company_id: companyId,
          run_id: runId,
          job_id: jobId,
          invocation_id: args.p_invocation_id,
          attempt: claim.attempt,
          actor_id: userId,
          membership_id: membershipId,
          membership_updated_at: membershipUpdatedAt,
          role: "admin",
          workspace_scopes: [workspace],
          workspace,
          task: equity ? "record_integrity" : "compliance_deadlines",
          job_kind: kind,
          schedule_id: id(44),
          schedule_version: "9007199254740993",
          revision,
          ledger_revision: equity ? "3" : null,
          targets: state.targets,
          offset,
          next_offset: end < state.items.length ? end : null,
          complete: end >= state.items.length,
          items: state.items.slice(offset, end),
        });
        return;
      }
      case "read_sweep_instrument_review":
        if (args.p_offset === 2 && args.p_expected_revision === revision) {
          reviews.push(args.p_material);
          send(response, receipts[args.p_material]);
        } else response.writeHead(404).end();
        return;
      case "read_agent_job_manifest": {
        const head = rows.length;
        const through = args.p_through_sequence ?? head;
        const last = Math.min(through, args.p_after_sequence + args.p_limit);
        send(response, [
          {
            company_id: companyId,
            run_id: runId,
            run_status: "running",
            committed_last_sequence: head,
            through_sequence: through,
            next_after_sequence: last < through ? last : null,
            entries: rows
              .slice(args.p_after_sequence, last)
              .map(({ sequence, payload_id, purpose }) => ({
                sequence,
                payload_id,
                purpose,
              })),
          },
        ]);
        return;
      }
      case "read_agent_job_events":
        send(
          response,
          rows.slice(
            args.p_after_sequence,
            args.p_after_sequence + args.p_limit,
          ),
        );
        return;
      case "append_agent_job_event": {
        if (args.p_sequence !== rows.length + 1) {
          response.writeHead(409).end();
          return;
        }
        const receipt = {
          company_id: companyId,
          run_id: runId,
          actor_id: userId,
          sequence: args.p_sequence,
          payload_id: args.p_payload_id,
          purpose: args.p_purpose,
          created_at: membershipUpdatedAt,
        };
        rows.push({ ...receipt, envelope: args.p_envelope });
        send(response, [receipt]);
        return;
      }
      default:
        response.writeHead(404).end();
    }
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const url = `http://127.0.0.1:${address.port}`;
  const run = createWorkerSweepRunner({
    journal: { companyKeys, readWrappedCompanyKey: async () => wrappedKey },
    compliance: {
      now: () => new Date("2027-01-02T03:30:00Z"),
      timeZone: "America/New_York",
      leadDays: 1,
    },
    env: {
      NEXT_PUBLIC_SUPABASE_URL: url,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
      SUPABASE_SERVICE_ROLE_KEY: service,
      AGENT_INVOCATION_COMMIT_ONLY_GATEWAY: url,
    },
  });
  if (!run) throw new Error();
  return {
    run: (receipt: unknown = claim) =>
      run(receipt, new AbortController().signal),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
    db,
    claim,
    state,
    calls,
    filings,
    facts,
    reviews,
    rows,
    sensitive,
  };
}
