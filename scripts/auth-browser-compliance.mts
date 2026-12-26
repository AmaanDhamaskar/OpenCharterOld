import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { claimsSchema } from "../apps/worker/src/agent/journal/schema.ts";
import type {
  ComplianceReadResult,
  ComplianceSelection,
} from "../apps/worker/src/agent/readers/compliance/index.ts";
import { readClaims } from "../apps/worker/src/agent/readers/compliance/transport.ts";
import { createAgentRunReaders } from "../apps/worker/src/agent/readers/index.ts";
import { deriveAgentRunGrant } from "../packages/core/src/agent-grants.ts";
import {
  complianceBrowserFixture,
  membershipUpdatedAt,
} from "./auth-browser-compliance-fixture.mts";
import { withComplianceGateway } from "./auth-browser-compliance-proxy.mts";

class CheckFailure extends Error {}

function requireCheck(condition: unknown, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function twoPassTrace(
  ranges: readonly string[],
  pageStatus = 206,
  finalStatus = 200,
) {
  const pages = ranges.map((range) => ({
    resource: "obligations",
    status: pageStatus,
    range,
    exactCount: true,
  }));
  return [
    { resource: "auth", status: 200 },
    { resource: "run", status: 200 },
    ...pages,
    ...pages,
    { resource: "run", status: finalStatus },
  ];
}

type VerificationOptions = {
  apiPort: number;
  anonKey: string;
  serviceKey: string;
  query: (sql: string, signal: AbortSignal) => Promise<string>;
  signal: AbortSignal;
};

export async function verifyComplianceGateway({
  apiPort,
  anonKey,
  serviceKey,
  query,
  signal,
}: VerificationOptions) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  const api = `http://127.0.0.1:${apiPort}`;

  async function requestJson(
    path: string,
    bearer: string,
    failure: string,
    body?: object,
  ): Promise<unknown> {
    let status: number | undefined;
    try {
      const response = await fetch(api + path, {
        method: body ? "POST" : "GET",
        headers: {
          apikey: bearer === serviceKey ? serviceKey : anonKey,
          Authorization: `Bearer ${bearer}`,
          ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.any([deadline, AbortSignal.timeout(5_000)]),
      });
      status = response.status;
      if (response.ok) return await response.json();
      await response.body?.cancel();
    } catch {
      // Keep URLs, request details and response bodies out of diagnostics.
    }
    throw new CheckFailure(status ? `${failure} HTTP ${status}.` : failure);
  }

  try {
    const account = await requestJson(
      "/auth/v1/admin/generate_link",
      serviceKey,
      "Could not create the fictional Compliance account.",
      {
        type: "signup",
        email: `${randomUUID()}@example.test`,
        password: `Aa1!${randomBytes(32).toString("base64url")}`,
      },
    );
    requireCheck(
      account &&
        typeof account === "object" &&
        "id" in account &&
        typeof account.id === "string" &&
        uuid.test(account.id) &&
        "hashed_token" in account &&
        typeof account.hashed_token === "string" &&
        account.hashed_token.length > 0 &&
        account.hashed_token.length <= 1024 &&
        "verification_type" in account &&
        account.verification_type === "signup",
      "The fictional Compliance confirmation receipt is invalid.",
    );
    const userId = account.id;
    // Confirm in a POST body so the one-time token never enters a URL.
    const signedIn = await requestJson(
      "/auth/v1/verify",
      anonKey,
      "Could not confirm the fictional Compliance account and create its session.",
      { type: account.verification_type, token_hash: account.hashed_token },
    );
    requireCheck(
      signedIn &&
        typeof signedIn === "object" &&
        "access_token" in signedIn &&
        typeof signedIn.access_token === "string",
      "The fictional Compliance sign-in receipt is invalid.",
    );
    const accessToken = signedIn.access_token;
    const claims = claimsSchema.safeParse(readClaims(accessToken));
    requireCheck(
      claims.success && claims.data.sub === userId,
      "The fictional Compliance sign-in did not issue an authenticated session.",
    );

    const f = complianceBrowserFixture(userId);
    await query(f.seed, deadline);
    const { companyId, membershipId, revised } = f;
    const { obligationId, revision, source, dueOn } = revised;

    const foreignRows = await requestJson(
      `/rest/v1/obligations?select=id&company_id=eq.${f.foreignCompanyId}`,
      accessToken,
      "Could not verify foreign-company obligation isolation.",
    );
    requireCheck(
      isDeepStrictEqual(foreignRows, []),
      "Compliance RLS exposed a foreign-company row.",
    );

    await requestJson(
      "/rest/v1/rpc/save_obligation",
      accessToken,
      "Could not revise the fictional obligation.",
      {
        p_company_id: companyId,
        p_title: source.title,
        p_kind: "deadline",
        p_due_on: dueOn,
        p_owner_id: userId,
        p_rule_reference: source.ruleReference,
        p_source_citation: source.sourceCitation,
        p_last_reviewed_on: source.lastReviewedOn,
        p_id: obligationId,
        p_expected_revision: revision - 1,
      },
    );

    const run = {
      companyId,
      userId,
      membershipId,
      membershipUpdatedAt,
      kind: "interactive",
      workspace: "compliance",
      task: "compliance_obligations",
    } as const;
    const runResponse = await requestJson(
      "/rest/v1/rpc/create_agent_run",
      accessToken,
      "Could not create the interactive Compliance run.",
      {
        p_company_id: companyId,
        p_actor_id: userId,
        p_membership_id: membershipId,
        p_membership_updated_at: membershipUpdatedAt,
        p_workspace_scope: run.workspace,
        p_task: run.task,
        p_request_id: randomUUID(),
      },
    );
    const receipt: unknown = Array.isArray(runResponse) && runResponse[0];
    requireCheck(
      receipt &&
        typeof receipt === "object" &&
        "run_id" in receipt &&
        typeof receipt.run_id === "string" &&
        uuid.test(receipt.run_id) &&
        "status" in receipt &&
        receipt.status === "queued",
      "The interactive Compliance run did not start in the queue.",
    );
    const session = { run, runId: receipt.run_id, accessToken };
    const grant = deriveAgentRunGrant(
      {
        companyId,
        userId,
        access: "membership",
        membership: {
          companyId,
          userId,
          id: membershipId,
          updatedAt: membershipUpdatedAt,
          role: "finance",
          workspace_scopes: ["compliance"],
        },
      },
      run,
    );
    requireCheck(
      grant && isDeepStrictEqual(grant.tools, ["read_obligations"]),
      "Could not issue an obligation-only grant for the fictional Compliance actor.",
    );
    const originalSessionId = claims.data.session_id;

    const exactTrace = twoPassTrace(["0-0/1"], 200);
    const emptyTrace = twoPassTrace(["*/0"], 200);
    const revokedTrace = twoPassTrace(["0-0/1"], 200, 403);
    const exact = {
      kind: "exact",
      obligationId,
      revision,
      status: "open",
    } as const;
    let revokeBeforeRelease = false;
    await withComplianceGateway(
      api,
      companyId,
      deadline,
      async (origin, observed) => {
        async function checkRead(
          label: string,
          selection: ComplianceSelection,
          expected: ComplianceReadResult,
          trace: ReturnType<typeof twoPassTrace>,
        ) {
          observed.length = 0;
          const readers = createAgentRunReaders(
            {
              NEXT_PUBLIC_SUPABASE_URL: origin,
              NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
            },
            {
              session,
              originalSessionId,
              grant,
              complianceSelection: selection,
            },
          );
          requireCheck(
            readers?.vaultReaders === null && readers.readLedger === null,
            "The Compliance run did not have isolated obligation access.",
          );
          const result = await readers.readObligations(
            { tool: "read_obligations", input: {} },
            deadline,
          );
          requireCheck(
            isDeepStrictEqual(observed, trace),
            `Unexpected Compliance gateway sequence or exact-count metadata for ${label}.`,
          );
          requireCheck(
            isDeepStrictEqual(result, expected),
            `Unexpected Compliance facts or coverage for ${label}.`,
          );
        }

        await checkRead(
          "the revised selection",
          exact,
          { kind: "verified", coverage: "complete", facts: [revised] },
          exactTrace,
        );
        await checkRead(
          "the complete list",
          { kind: "list" },
          { kind: "verified", coverage: "complete", facts: f.complete },
          twoPassTrace(["0-7/10", "8-9/10"]),
        );
        await checkRead(
          "the empty completed filter",
          { kind: "list", status: "completed" },
          { kind: "verified", coverage: "complete", facts: [] },
          emptyTrace,
        );
        await checkRead(
          "the stale selection",
          { ...exact, revision: revision - 1 },
          { kind: "gap", reason: "missing_or_changed" },
          emptyTrace,
        );
        await query(f.expand, deadline);
        await checkRead(
          "the bounded partial list",
          { kind: "list" },
          { kind: "verified", coverage: "partial", facts: f.partial },
          twoPassTrace(["0-7/25", "8-15/25", "16-23/25"]),
        );

        await requestJson(
          "/rest/v1/rpc/close_obligation",
          accessToken,
          "Could not attach the fictional completion evidence.",
          {
            p_company_id: companyId,
            p_id: obligationId,
            p_expected_revision: revision,
            p_evidence_document_id: f.documentId,
            p_evidence_document_version_id: f.versionId,
          },
        );
        const completed = {
          ...revised,
          status: "completed",
          revision: revision + 1,
          citation: { ...revised.citation, revision: revision + 1 },
        } as const;
        const completedSelection = {
          ...exact,
          status: completed.status,
          revision: completed.revision,
        };
        await checkRead(
          "the completed selection with evidence",
          completedSelection,
          { kind: "verified", coverage: "complete", facts: [completed] },
          exactTrace,
        );
        revokeBeforeRelease = true;
        await checkRead(
          "grant loss before release",
          completedSelection,
          { kind: "gap", reason: "denied" },
          revokedTrace,
        );
      },
      async (observed) => {
        if (!revokeBeforeRelease) return;
        requireCheck(
          isDeepStrictEqual(observed, exactTrace.slice(0, -1)),
          "Both Compliance passes must reach the gateway before grant loss.",
        );
        requireCheck(
          (await query(f.revoke, deadline)) === "t",
          "Could not revoke the fictional Compliance scope.",
        );
        revokeBeforeRelease = false;
      },
    );
  } catch (error) {
    if (error instanceof CheckFailure) throw error;
    throw new Error("Could not verify the disposable Compliance gateway.", {
      cause: error,
    });
  }
}
