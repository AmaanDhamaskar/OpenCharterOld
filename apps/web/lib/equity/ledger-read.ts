import "server-only";

import {
  EquityLedgerReadError,
  readBoundEquityLedgerSnapshot,
  readEquityLedgerSnapshot,
  readEquityLedgerSnapshotWithEvidence,
  type DecodeEquityEvidenceJson,
  type OpenEquityLedgerSession,
} from "@opencharter/core/server/equity-ledger";
import { supabaseConfig } from "../auth/config.ts";
import { getEquityLedgerSession } from "../auth/session.ts";
import { createSessionClient } from "../auth/supabase.ts";
import { EquitySessionBinding } from "./index.ts";

export { EquityLedgerReadError };

export type EquityLedgerTransport = {
  checkBeforeFetch: () => void;
  requestFetch: typeof fetch;
};

const openSession = async (
  { companyId, userId }: Parameters<OpenEquityLedgerSession>[0],
  signal: AbortSignal,
  checkDeadline: () => void,
  transport?: EquityLedgerTransport,
): ReturnType<OpenEquityLedgerSession> => {
  const config = supabaseConfig();
  if (!config) throw new EquityLedgerReadError("unavailable");

  function check() {
    checkDeadline();
    transport?.checkBeforeFetch();
  }

  const requestFetch = transport?.requestFetch;

  async function verifySession() {
    check();
    const session = await getEquityLedgerSession(signal, check, requestFetch);
    check();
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
    requestFetch:
      transport &&
      ((input, init) => {
        check();
        return transport.requestFetch(input, init);
      }),
    async recheckSession() {
      const current = await verifySession();
      if (current.bearer !== bearer || current.expiry !== expiry)
        throw new EquityLedgerReadError("unauthenticated");
    },
    async verifyBearer() {
      check();
      const client = await createSessionClient(signal, check, requestFetch);
      check();
      if (!client) throw new EquityLedgerReadError("unavailable");
      if (expiry <= Date.now())
        throw new EquityLedgerReadError("unauthenticated");
      // PostgREST can accept an unexpired bearer after Auth revokes its session.
      const { data, error } = await client.auth.getUser(
        bearer.slice("Bearer ".length),
      );
      check();
      if (error || data.user?.id !== userId || data.user.is_anonymous !== false)
        throw new EquityLedgerReadError("unauthenticated");
    },
  };
};

// Private scenario reads bind their RPCs to the same authenticated session.
export { openSession as openEquityLedgerSession };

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

export function readBoundEquityLedger(input: unknown, signal?: AbortSignal) {
  return readBoundEquityLedgerSnapshot(
    input,
    openSession,
    ({ snapshot, selection }) => ({ snapshot, selection }),
    signal,
  );
}

export function readEquityProposalSelection(
  input: unknown,
  signal?: AbortSignal,
) {
  let readSession: EquitySessionBinding;
  return readBoundEquityLedgerSnapshot(
    { mode: "continuation", selection: input },
    async (...args) => {
      const session = await openSession(...args);
      readSession = new EquitySessionBinding(session.bearer, session.expiry);
      return session;
    },
    ({ selection }) => ({ selection, readSession }),
    signal,
  );
}

export async function readBoundEquityLedgerWithEvidence(
  input: unknown,
  decodeEvidenceJson: DecodeEquityEvidenceJson,
  signal?: AbortSignal,
  transport?: EquityLedgerTransport,
) {
  if (typeof decodeEvidenceJson !== "function")
    throw new EquityLedgerReadError("unavailable");
  return readBoundEquityLedgerSnapshot(
    input,
    (scope, readSignal, checkDeadline) =>
      openSession(scope, readSignal, checkDeadline, transport),
    ({ snapshot, selection, postedEvidence }) => {
      if (!postedEvidence) throw new EquityLedgerReadError("unavailable");
      return { snapshot: { ...snapshot, postedEvidence }, selection };
    },
    signal,
    decodeEvidenceJson,
  );
}

type BoundLedger = Awaited<ReturnType<typeof readBoundEquityLedger>>;
type LedgerOperation = {
  signal: AbortSignal;
  checkActive: () => void;
  postRpc: (
    name: string,
    args: Readonly<{ p_format: "ocf" | "csv" }>,
  ) => Promise<Response>;
};

// Trusted server code can consume the snapshot using its original bearer.
export function withBoundEquityLedger<T>(
  input: unknown,
  use: (read: BoundLedger, operation: LedgerOperation) => Promise<T>,
  signal?: AbortSignal,
) {
  let session: Awaited<ReturnType<OpenEquityLedgerSession>>;
  return readBoundEquityLedgerSnapshot(
    input,
    async (...args) => {
      session = await openSession(...args);
      return session;
    },
    async ({ snapshot, selection }, activity) => {
      const { url, key, bearer } = session;
      const { signal, checkActive, recheckAuthority } = activity;
      let active = true;
      const postRpc: LedgerOperation["postRpc"] = async (
        name,
        { p_format },
      ) => {
        if (!active) throw new EquityLedgerReadError("unavailable");
        if (!/^[a-z][a-z0-9_]*$/u.test(name))
          throw new EquityLedgerReadError("invalid_request");
        const body = JSON.stringify({
          p_format,
          p_company_id: selection.companyId,
          p_actor_id: selection.userId,
          p_membership_id: selection.membershipId,
          p_membership_updated_at: selection.membershipUpdatedAt,
          p_ledger_revision: selection.revision,
        });
        checkActive();
        const response = await fetch(new URL(`/rest/v1/rpc/${name}`, url), {
          method: "POST",
          cache: "no-store",
          redirect: "error",
          headers: {
            Accept: "application/json",
            "Accept-Encoding": "identity",
            "Cache-Control": "no-store",
            "Content-Type": "application/json",
            apikey: key,
            Authorization: bearer,
          },
          body,
          signal,
        }).catch(() => {
          checkActive();
          throw new EquityLedgerReadError("unavailable");
        });
        checkActive();
        return response;
      };

      let result: T;
      try {
        result = await use(
          { snapshot, selection },
          { signal, checkActive, postRpc },
        );
      } finally {
        active = false;
      }
      await recheckAuthority();
      return result;
    },
    signal,
  );
}
