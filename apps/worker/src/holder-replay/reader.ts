import {
  validateOcfObject,
  type OcfObject,
} from "@opencharter/equity/validation";
import { withHolderAuthority, type VerifiedHolder } from "./authority.ts";
import { ledgerByteLimit, pageSize, replayPage } from "./schema.ts";
import {
  createHolderReplayTransport,
  HolderReplayError,
  type HolderReplayTransport,
  unavailable,
} from "./transport.ts";

export { HolderReplayError };

type ProjectionInput = Readonly<{
  mappingId: string;
  stakeholderId: string;
  stakeholderOcfId: string;
  objects: readonly OcfObject[];
  signal: AbortSignal;
}>;

async function assembleLedger(
  transport: HolderReplayTransport,
  { identity, activeSession }: VerifiedHolder,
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
    return withHolderAuthority(
      transport,
      input,
      accessToken,
      async (holder) => {
        const ledger = await assembleLedger(transport, holder);
        holder.activeSession.check();
        let projection: Projection;
        try {
          projection = await project({
            mappingId: holder.identity.p_mapping_id,
            stakeholderId: holder.identity.p_stakeholder_id,
            objects: ledger.objects,
            stakeholderOcfId: ledger.stakeholderOcfId,
            signal: holder.activeSession.signal,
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
      },
      cancellation,
    );
  };
}
