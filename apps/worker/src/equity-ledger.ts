import {
  EquityLedgerReadError,
  readEquityLedgerSnapshot,
  readEquityLedgerSnapshotWithEvidence,
  type DecodeEquityEvidenceJson,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import type { EquityGrant } from "./equity-auth.ts";
import { verifyEquityUser } from "./equity-session.ts";
import { getVaultSessionTransport } from "./vault-auth.ts";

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
      async ({ userId }, readSignal, checkDeadline) => {
        async function verifyBearer() {
          checkDeadline();
          const user = await verifyEquityUser(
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
          return user.expiry;
        }
        const expiry = await verifyBearer();
        return {
          url,
          key,
          bearer: `Bearer ${accessToken}`,
          expiry,
          expectedGrant,
          async verifyBearer() {
            await verifyBearer();
          },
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
