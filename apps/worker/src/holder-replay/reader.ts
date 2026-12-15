import {
  validateOcfObject,
  type OcfObject,
} from "@opencharter/equity/validation";
import { verifyEquityUser } from "../equity-session.ts";
import {
  callerClaims,
  holderSelection,
  ledgerByteLimit,
  mappingResponse,
  pageSize,
  replayPage,
  type HolderSelection,
} from "./schema.ts";
import {
  createHolderReplayTransport,
  HolderReplayError,
  jwtPayload,
  unavailable,
} from "./transport.ts";

export { HolderReplayError };

const deadlineMs = 10_000;
type Transport = NonNullable<ReturnType<typeof createHolderReplayTransport>>;
type Activity = {
  signal: AbortSignal;
  check: () => void;
};

type ProjectionInput = Readonly<{
  mappingId: string;
  stakeholderId: string;
  stakeholderOcfId: string;
  objects: readonly OcfObject[];
  signal: AbortSignal;
}>;

async function resolveHolder(
  transport: Transport,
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
    binding.recipient_membership_updated_at !== selection.membership_updated_at
  ) {
    throw new HolderReplayError("forbidden");
  }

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
  };
}

async function assembleLedger(
  transport: Transport,
  { identity, activeSession }: Awaited<ReturnType<typeof resolveHolder>>,
) {
  const objects: OcfObject[] = [];
  const objectTypes = new Map<string, OcfObject["object_type"]>();
  let byteBudget = ledgerByteLimit;
  let revision: string | null = null;
  let count: number | null = null;
  let stakeholderOcfId: string | undefined;
  let currentRevision = 0n;
  let currentPosition = 0;
  do {
    const result = await transport.page(
      {
        ...identity,
        p_offset: objects.length,
        p_ledger_revision: revision,
        p_row_count: count,
      },
      activeSession,
      byteBudget,
    );
    byteBudget -= result.bytes;
    const parsed = replayPage.safeParse(result.value);
    if (!parsed.success) throw unavailable();
    const page = parsed.data;
    const expectedSize = Math.min(pageSize, page.row_count - page.offset);
    if (
      page.company_id !== identity.p_company_id ||
      page.recipient_id !== identity.p_recipient_id ||
      page.membership_id !== identity.p_membership_id ||
      page.membership_updated_at !== identity.p_membership_updated_at ||
      page.mapping_id !== identity.p_mapping_id ||
      page.stakeholder_id !== identity.p_stakeholder_id ||
      page.offset !== objects.length ||
      page.objects.length !== expectedSize ||
      (revision !== null &&
        (page.ledger_revision !== revision ||
          page.row_count !== count ||
          page.stakeholder_ocf_id !== stakeholderOcfId))
    ) {
      throw unavailable();
    }

    revision = page.ledger_revision;
    count = page.row_count;
    stakeholderOcfId = page.stakeholder_ocf_id;
    const head = BigInt(revision);
    if (head > BigInt(count)) throw unavailable();

    for (const row of page.objects) {
      activeSession.check();
      const nextRevision = BigInt(row.ledger_revision);
      if (nextRevision === currentRevision + 1n && nextRevision <= head) {
        currentRevision = nextRevision;
        currentPosition = 0;
      }
      currentPosition++;
      if (
        nextRevision !== currentRevision ||
        row.position !== currentPosition
      ) {
        throw unavailable();
      }
      const validated = validateOcfObject(row.payload);
      if (!validated.ok) throw unavailable();
      const object = validated.value;
      if (typeof object.id !== "string" || objectTypes.has(object.id))
        throw unavailable();
      objectTypes.set(object.id, object.object_type);
      objects.push(object);
    }
  } while (objects.length < count);

  if (
    objects.length !== count ||
    currentRevision.toString() !== revision ||
    objectTypes.get(stakeholderOcfId) !== "STAKEHOLDER"
  ) {
    throw unavailable();
  }
  return { objects, stakeholderOcfId, revision, count };
}

/** Confirm the private holder projection's authority before returning it. */
export function createSupabaseHolderReplayReader(env: NodeJS.ProcessEnv) {
  const transport = createHolderReplayTransport(env);
  if (!transport) return null;

  return async function withHolderReplay<Projection>(
    input: unknown,
    accessToken: string,
    project: (input: ProjectionInput) => Projection | Promise<Projection>,
    cancellation?: AbortSignal,
  ): Promise<Projection> {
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
      const work = async () => {
        const holder = await resolveHolder(
          transport,
          selection.data,
          accessToken,
          activity,
        );
        const ledger = await assembleLedger(transport, holder);
        holder.activeSession.check();
        let projection: Projection;
        try {
          projection = await project({
            mappingId: holder.identity.p_mapping_id,
            stakeholderId: holder.identity.p_stakeholder_id,
            objects: ledger.objects,
            stakeholderOcfId: ledger.stakeholderOcfId,
            signal,
          });
        } catch {
          throw unavailable();
        }

        await holder.verifyBearer();
        const confirmed = await transport.confirm(
          {
            ...holder.identity,
            p_ledger_revision: ledger.revision,
            p_row_count: ledger.count,
          },
          holder.activeSession,
        );
        if (confirmed.value !== true) throw unavailable();
        holder.activeSession.check();
        return projection;
      };
      const result = await Promise.race([interrupted, work()]);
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
  };
}
