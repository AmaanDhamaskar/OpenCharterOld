import {
  EquityLedgerReadError,
  readEquityLedgerSnapshot,
  readEquityLedgerSnapshotWithEvidence,
  type DecodeEquityEvidenceJson,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import { z } from "zod";
import type { EquityGrant } from "./equity-auth.ts";
import { getVaultSessionTransport, verifySupabaseUser } from "./vault-auth.ts";

const jwt = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/u;
const tokenClaims = z.object({ exp: z.int().positive() });

function tokenExpiry(accessToken: string) {
  const payload = jwt.exec(accessToken)?.[1];
  if (!payload) throw new EquityLedgerReadError("unauthenticated");

  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    );
    const expiry = tokenClaims.parse(decoded).exp * 1000;
    if (Number.isSafeInteger(expiry) && expiry > Date.now()) return expiry;
  } catch {
    // A malformed token is handled like an expired token.
  }
  throw new EquityLedgerReadError("unauthenticated");
}

function createReader<Snapshot>(
  env: NodeJS.ProcessEnv,
  readSnapshot: (
    input: unknown,
    openSession: OpenEquityLedgerSession,
    signal: AbortSignal,
  ) => Promise<Snapshot>,
) {
  const transport = getVaultSessionTransport(env);
  if (!transport) return null;
  const { url, key, request } = transport;

  return (grant: EquityGrant, signal: AbortSignal) => {
    const { company_id: companyId, actor_id: userId, accessToken } = grant;
    const expectedGrant = {
      company_id: companyId,
      user_id: userId,
      id: grant.membership_id,
      updated_at: grant.membership_updated_at,
      role: grant.role,
      workspace_scopes: [...grant.workspace_scopes],
    };
    return readSnapshot(
      { companyId, userId },
      async ({ userId }, readSignal) => {
        // Claims can shorten the lifetime. Auth verifies the exact token and actor.
        const expiry = tokenExpiry(accessToken);
        async function verifyBearer() {
          const user = await verifySupabaseUser(
            request,
            accessToken,
            userId,
            readSignal,
          );
          if (user.status === 401)
            throw new EquityLedgerReadError("unauthenticated");
          if (user.status === 403) throw new EquityLedgerReadError("forbidden");
          if (user.status !== 200)
            throw new EquityLedgerReadError("unavailable");
        }
        await verifyBearer();
        return {
          url,
          key,
          bearer: `Bearer ${accessToken}`,
          expiry,
          expectedGrant,
          verifyBearer,
        };
      },
      signal,
    );
  };
}

// Internal only. The handler supplies its T26 grant and request signal.
export function createSupabaseEquityLedgerReader(env: NodeJS.ProcessEnv) {
  return createReader(env, readEquityLedgerSnapshot);
}

export function createSupabaseEquityLedgerReaderWithEvidence(
  env: NodeJS.ProcessEnv,
  decodeEvidenceJson: DecodeEquityEvidenceJson,
) {
  return createReader(env, (input, openSession, signal) =>
    readEquityLedgerSnapshotWithEvidence(
      input,
      openSession,
      decodeEvidenceJson,
      signal,
    ),
  );
}
