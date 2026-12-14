import "server-only";

import {
  EquityLedgerReadError,
  readEquityLedgerSnapshot,
  readEquityLedgerSnapshotWithEvidence,
  type DecodeEquityEvidenceJson,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import { supabaseConfig } from "../auth/config";
import { getVaultSession } from "../auth/session";
import { createSessionClient } from "../auth/supabase";

export { EquityLedgerReadError };

const openSession: OpenEquityLedgerSession = async (
  { companyId, userId },
  signal,
) => {
  const config = supabaseConfig();
  if (!config) throw new EquityLedgerReadError("unavailable");

  async function verifySession() {
    signal.throwIfAborted();
    const session = await getVaultSession(signal);
    signal.throwIfAborted();
    if (session.status !== "authorized")
      throw new EquityLedgerReadError(session.status);
    if (session.companyId !== companyId || session.userId !== userId) {
      throw new EquityLedgerReadError("forbidden");
    }
    return session;
  }

  const { bearer, expiry } = await verifySession();
  return {
    ...config,
    bearer,
    expiry,
    async recheckSession() {
      const current = await verifySession();
      if (current.bearer !== bearer || current.expiry !== expiry)
        throw new EquityLedgerReadError("unauthenticated");
    },
    async verifyBearer() {
      const client = await createSessionClient(signal);
      if (!client) throw new EquityLedgerReadError("unavailable");
      signal.throwIfAborted();
      if (expiry <= Date.now())
        throw new EquityLedgerReadError("unauthenticated");
      // PostgREST can accept an unexpired bearer after Auth revokes its session.
      const { data, error } = await client.auth.getUser(
        bearer.slice("Bearer ".length),
      );
      if (error || data.user?.id !== userId)
        throw new EquityLedgerReadError("unauthenticated");
    },
  };
};

export function readEquityLedger(input: unknown) {
  return readEquityLedgerSnapshot(input, openSession);
}

export function readEquityLedgerWithEvidence(
  input: unknown,
  decodeEvidenceJson: DecodeEquityEvidenceJson,
  signal?: AbortSignal,
) {
  return readEquityLedgerSnapshotWithEvidence(
    input,
    openSession,
    decodeEvidenceJson,
    signal,
  );
}
