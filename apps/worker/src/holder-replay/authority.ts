import { verifyEquityUser } from "../equity-session.ts";
import {
  callerClaims,
  holderSelection,
  mappingResponse,
  type HolderSelection,
} from "./schema.ts";
import {
  type HolderReplayTransport,
  HolderReplayError,
  jwtPayload,
  unavailable,
} from "./transport.ts";

const deadlineMs = 10_000;

type Activity = {
  signal: AbortSignal;
  check: () => void;
};

async function resolveHolder(
  transport: HolderReplayTransport,
  selection: HolderSelection,
  token: string,
  activity: Activity,
) {
  const claims = callerClaims.safeParse(jwtPayload(token)?.claims);
  if (!claims.success || !transport.isDistinctBearer(token))
    throw new HolderReplayError("unauthenticated");
  if (claims.data.sub !== selection.actor_id)
    throw new HolderReplayError("forbidden");

  const verifyBearer = async () => {
    activity.check();
    const verified = await verifyEquityUser(
      async () => transport.verifyUser(token, activity),
      token,
      selection.actor_id,
      activity.signal,
    );
    activity.check();
    if (verified.status === 401) throw new HolderReplayError("unauthenticated");
    if (verified.status === 403) throw new HolderReplayError("forbidden");
    if (verified.status !== 200) throw unavailable();
    return verified;
  };

  const user = await verifyBearer();
  const activeSession = {
    signal: activity.signal,
    check() {
      activity.check();
      if (user.expiry <= Date.now())
        throw new HolderReplayError("unauthenticated");
    },
  };

  // T81 proves the live grant and restricts lookup to this caller's mapping.
  async function readBinding() {
    const result = await transport.mapping(
      token,
      {
        p_company_id: selection.company_id,
        p_actor_id: user.id,
        p_actor_membership_id: selection.membership_id,
        p_actor_membership_updated_at: selection.membership_updated_at,
        p_recipient_id: user.id,
      },
      activeSession,
    );
    const mapping = mappingResponse.safeParse(result.value);
    if (!mapping.success) throw unavailable();
    const data = mapping.data;
    const admin = data !== null && "mapping" in data;
    if (admin && data.mapping && data.revision === "0") throw unavailable();
    const binding = admin ? data.mapping : data;
    if (
      !binding?.recipient_verified ||
      binding.company_id !== selection.company_id ||
      binding.recipient_id !== user.id ||
      binding.recipient_membership_id !== selection.membership_id ||
      binding.recipient_membership_updated_at !==
        selection.membership_updated_at
    ) {
      throw new HolderReplayError("forbidden");
    }

    return binding;
  }

  const binding = await readBinding();
  const { is_anonymous } = claims.data;
  return {
    identity: {
      p_company_id: selection.company_id,
      p_recipient_id: user.id,
      p_membership_id: selection.membership_id,
      p_membership_updated_at: selection.membership_updated_at,
      p_mapping_id: binding.mapping_id,
      p_stakeholder_id: binding.stakeholder_id,
      p_verified_claims: { sub: user.id, is_anonymous },
    },
    activeSession,
    verifyBearer,
    async recheckBinding() {
      await verifyBearer();
      const current = await readBinding();
      if (
        current.mapping_id !== binding.mapping_id ||
        current.stakeholder_id !== binding.stakeholder_id
      ) {
        throw new HolderReplayError("forbidden");
      }
      activeSession.check();
    },
  };
}

export type VerifiedHolder = Awaited<ReturnType<typeof resolveHolder>>;

export async function withHolderAuthority<Result>(
  transport: HolderReplayTransport,
  input: unknown,
  accessToken: string,
  work: (holder: VerifiedHolder) => Promise<Result>,
  cancellation?: AbortSignal,
): Promise<Result> {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([timeout.signal, cancellation])
    : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  const activity = {
    signal,
    check() {
      if (performance.now() >= deadline) timeout.abort();
      signal.throwIfAborted();
    },
  };
  let onAbort: (() => void) | undefined;
  try {
    activity.check();
    const selection = holderSelection.safeParse(input);
    if (!selection.success) throw new HolderReplayError("invalid_request");

    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new HolderReplayError("cancelled"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const resolve = async () => {
      const holder = await resolveHolder(
        transport,
        selection.data,
        accessToken,
        activity,
      );
      return work(holder);
    };
    const result = await Promise.race([interrupted, resolve()]);
    activity.check();
    return result;
  } catch (error) {
    if (timeout.signal.aborted || performance.now() >= deadline)
      throw new HolderReplayError("timeout");
    if (cancellation?.aborted) throw new HolderReplayError("cancelled");
    if (error instanceof HolderReplayError) throw error;
    throw unavailable();
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
