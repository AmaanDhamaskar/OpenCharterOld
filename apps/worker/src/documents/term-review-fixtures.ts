import {
  generateCompanyKey,
  loadMasterKey,
  sealDocumentPayload,
} from "@opencharter/signing";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterEach, vi } from "vitest";
import { extractTermProposals } from "./proposals.ts";

export const source = {
  companyId: "10000000-0000-4000-8000-000000000001",
  documentId: "30000000-0000-4000-8000-000000000003",
  versionId: "40000000-0000-4000-8000-000000000004",
};
export const userId = "20000000-0000-4000-8000-000000000002";
export const otherId = "abcdef00-0000-4000-8000-000000000005";
export const submissionId = "abcdef00-0000-4000-8000-000000000006";
export const createdAt = "2026-01-01T00:00:00.123456+00:00";
export const version = {
  documentId: source.documentId,
  versionId: source.versionId,
};
export const reviewRequest = { ...version, page: 2 };
export const decideRequest = {
  ...version,
  proposalIndex: 0,
  action: "confirm",
  submissionId,
} as const;
export const dbSource = {
  company_id: source.companyId,
  document_id: source.documentId,
  document_version_id: source.versionId,
};
export const pages = [
  {
    page: 1,
    text: "Fictional 🔒 agreement\nPurchase Amount: USD 9,007,199,254,740,993.0500",
  },
  { page: 2, text: "Exact second page\n" },
];
export const proposals = extractTermProposals(pages);
export const procedures = {
  status: "get_document_extraction_status",
  derivative: "read_document_extraction_derivative",
  decisions: "read_document_term_decisions",
  write: "record_document_term_decision",
} as const;

const servers: Server[] = [];
const keys: Buffer[] = [];
afterEach(async () => {
  keys.splice(0).forEach((key) => key.fill(0));
  vi.unstubAllEnvs();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  return `http://127.0.0.1:${address.port}`;
}

type Call = { procedure: string; args: Record<string, unknown> };
type Reply = {
  body: Record<string, unknown>;
  http?: number;
  preferenceApplied?: string;
};
type Intercept = (call: Call, reply: Reply) => Reply | undefined;

export async function setup(
  gateway: "verified" | "unconfigured" | "mismatched" = "verified",
  protocol: "http" | "https" = "http",
) {
  const [{ createHealthServer }, { createWorkerVaultOptions }] =
    await Promise.all([import("../health.ts"), import("../worker-vault.ts")]);
  const companyKey = generateCompanyKey();
  const masterKey = generateCompanyKey();
  keys.push(companyKey, masterKey);
  vi.stubEnv("APP_ENCRYPTION_KEY", masterKey.toString("base64"));
  const companyKeys = loadMasterKey();
  const wrappedKey = companyKeys.wrapCompanyKey(source.companyId, companyKey);
  const unwrapCompanyKey = vi.fn(companyKeys.unwrapCompanyKey);
  const seal = (
    purpose: "text" | "suggestions",
    data: unknown,
    versionId = source.versionId,
  ) =>
    sealDocumentPayload(
      companyKey,
      { ...source, versionId, purpose },
      Buffer.from(JSON.stringify(data)),
    );
  const envelopes = {
    text: seal("text", pages),
    suggestions: seal("suggestions", proposals),
  };
  const calls: Call[] = [];
  const requests: string[] = [];
  const serviceKey = [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from('{"role":"service_role"}').toString("base64url"),
    randomBytes(32).toString("base64url"),
  ].join(".");
  const records: Record<string, unknown>[] = [];
  const storeDismissal = (actorId: string, proposal = proposals[0]) => {
    const context = {
      ...source,
      purpose: "decision",
      decisionId: otherId,
      proposalIndex: 0,
      action: "dismiss",
      actorId,
    } as const;
    records.push({
      decision_id: context.decisionId,
      proposal_index: context.proposalIndex,
      action: context.action,
      actor_id: context.actorId,
      created_at: createdAt,
      decision_envelope: sealDocumentPayload(
        companyKey,
        context,
        Buffer.from(JSON.stringify({ proposal, reviewedValue: null })),
      ),
    });
    return {
      decisionId: otherId,
      proposalIndex: 0,
      action: "dismiss",
      actorId,
      createdAt,
      reviewedValue: null,
    };
  };

  const access = {
    member: true,
    authorized: true,
    current: true,
    canWrite: true,
  };
  let intercept: Intercept | undefined;
  const fail = (code: string): Reply => ({
    body: { code, message: "Synthetic upstream failure" },
    http: code === "42501" ? 403 : code === "23505" ? 409 : 400,
  });
  const result = ({ procedure, args }: Call): Reply => {
    if (!access.authorized) return fail("42501");
    if (
      args.p_company_id !== source.companyId ||
      args.p_actor_id !== userId ||
      args.p_document_id !== source.documentId ||
      args.p_version_id !== source.versionId
    )
      return fail("P0002");
    const metadata = {
      ...dbSource,
      page_count: pages.length,
      proposal_count: proposals.length,
    };
    switch (procedure) {
      case procedures.status:
        return {
          body: {
            ...metadata,
            status: "ready",
            is_current: access.current,
            has_pdf: true,
          },
        };
      case procedures.derivative: {
        const name = args.p_derivative;
        if (
          args.p_purpose !== "review" ||
          (name !== "text" && name !== "suggestions")
        )
          return fail("22023");
        return {
          body: {
            ...metadata,
            derivative: name,
            text_status: "text",
            wrapped_key: wrappedKey,
            encrypted_payload: envelopes[name],
          },
        };
      }
      case procedures.decisions:
        return {
          body: { ...dbSource, wrapped_key: wrappedKey, decisions: records },
        };
      case procedures.write: {
        if (!access.current) return fail("P0002");
        if (!access.canWrite) return fail("P0002");
        if (
          records.some(
            ({ proposal_index }) => proposal_index === args.p_proposal_index,
          )
        )
          return fail("23505");
        const entry = {
          decision_id: args.p_decision_id,
          proposal_index: args.p_proposal_index,
          action: args.p_action,
          actor_id: args.p_actor_id,
          created_at: createdAt,
        };
        records.push({ ...entry, decision_envelope: args.p_decision_envelope });
        return { body: { ...dbSource, ...entry } };
      }
      default:
        return fail("22023");
    }
  };

  const upstream = await listen(
    createServer(async (request, response) => {
      const path = new URL(request.url!, "http://127.0.0.1").pathname;
      const send = (body: unknown, status = 200, preference?: string) => {
        if (preference !== undefined)
          response.setHeader("Preference-Applied", preference);
        response
          .writeHead(status, { "Content-Type": "application/json" })
          .end(JSON.stringify(body));
      };
      requests.push(path);
      const isRpc = path.startsWith("/rest/v1/rpc/");
      const bearer = isRpc ? serviceKey : "synthetic-review-token";
      const apiKey = isRpc ? serviceKey : "synthetic-public-key";
      if (
        request.headers.authorization !== `Bearer ${bearer}` ||
        request.headers.apikey !== apiKey
      )
        return send({}, 403);
      if (path === "/auth/v1/user") return send({ id: userId });
      if (path === "/rest/v1/memberships")
        return send(
          access.member
            ? [{ company_id: source.companyId, user_id: userId }]
            : [],
        );
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      const call: Call = {
        procedure: path.split("/").at(-1)!,
        args: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      };
      calls.push(call);
      const fallback = result(call);
      const { body, http, preferenceApplied } =
        intercept?.(call, fallback) ?? fallback;
      return send(body, http, preferenceApplied);
    }),
  );
  const configuredOrigin = upstream.replace(/^http:/, protocol + ":");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", configuredOrigin);
  vi.stubEnv(
    "AGENT_VAULT_COMMIT_ONLY_GATEWAY",
    {
      verified: configuredOrigin,
      unconfigured: undefined,
      mismatched: "http://127.0.0.1:1",
    }[gateway],
  );
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-public-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", serviceKey);
  const worker = await listen(
    createHealthServer(
      createWorkerVaultOptions({ ...companyKeys, unwrapCompanyKey }),
    ),
  );
  const post = (
    operation: "review" | "decide",
    payload: object,
    claims = { companyId: source.companyId, userId },
  ) =>
    fetch(`${worker}/vault`, {
      method: "POST",
      headers: {
        Authorization: "Bearer synthetic-review-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...claims, operation, payload }),
    });
  return {
    access,
    calls,
    companyKey,
    envelopes,
    post,
    records,
    requests,
    seal,
    storeDismissal,
    unwrapCompanyKey,
    intercept(next: Intercept) {
      intercept = next;
    },
  };
}
