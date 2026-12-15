import { buildCapTable, type CapTable } from "@opencharter/equity/server";
import {
  createSupabaseHolderReplayReader,
  HolderReplayError,
} from "./reader.ts";
import { holderAsOf } from "./schema.ts";

function projectHolder(table: CapTable, stakeholderOcfId: string) {
  const { vesting, warrants } = table;
  if (!vesting.ok || !warrants.ok) throw new HolderReplayError("unavailable");

  const stockVesting = new Map(
    vesting.value.current
      .filter(({ position }) => position.stakeholderId === stakeholderOcfId)
      .map(({ position, vesting }) => [position.securityId, vesting]),
  );

  return {
    asOf: table.asOf,
    stakeholderOcfId,
    stock: table.outstanding.entries
      .filter(({ holderId }) => holderId === stakeholderOcfId)
      .map(({ securityId, stockClassId, shares }) => {
        const amounts = stockVesting.get(securityId);
        return {
          securityId,
          stockClassId,
          shares,
          vesting:
            amounts?.kind === "resolved"
              ? {
                  kind: amounts.kind,
                  vestedQuantity: amounts.vestedQuantity,
                  unvestedQuantity: amounts.unvestedQuantity,
                }
              : amounts
                ? { kind: amounts.kind }
                : null,
        };
      }),
    awards: vesting.value.awards.outstanding
      .filter(({ award }) => award.issuance.stakeholder_id === stakeholderOcfId)
      .map(
        ({
          award,
          vestedQuantity,
          unvestedQuantity,
          stoppedQuantity,
          exercisableQuantity,
          releasableQuantity,
          expiresOn,
        }) => ({
          securityId: award.issuance.security_id,
          stockClassId: award.stockClassId ?? null,
          kind: award.kind,
          shares: award.quantity,
          vestedQuantity,
          unvestedQuantity,
          stoppedQuantity,
          exercisableQuantity,
          releasableQuantity,
          expiresOn: expiresOn ?? null,
        }),
      ),
    pendingDeliveries: table.fullyDiluted.entries.flatMap((entry) => {
      if (
        entry.kind !== "pending-delivery" ||
        entry.holderId !== stakeholderOcfId
      )
        return [];
      return [
        {
          securityId: entry.securityId,
          stockClassId: entry.stockClassId,
          shares: entry.shares,
          settlesOn: entry.settlesOn,
        },
      ];
    }),
    warrants: warrants.value.outstanding
      .filter(({ holderId }) => holderId === stakeholderOcfId)
      .map(({ issuance, quantity, targetStockClassId }) => ({
        securityId: issuance.security_id,
        stockClassId: targetStockClassId ?? null,
        shares: quantity.kind === "exact" ? quantity.shares : null,
      })),
    convertibles: table.unpricedInstruments
      .filter(({ holderId }) => holderId === stakeholderOcfId)
      .map(({ securityId, principal }) => ({
        securityId,
        principal: { amount: principal.amount, currency: principal.currency },
      })),
  };
}

/** Read one holder through the verified replay boundary. */
export function createSupabaseHolderProjection(env: NodeJS.ProcessEnv) {
  const read = createSupabaseHolderReplayReader(env);
  if (!read) return null;

  return async function readHolder(
    selection: unknown,
    accessToken: string,
    asOf: unknown,
    cancellation?: AbortSignal,
  ) {
    const date = holderAsOf.safeParse(asOf);
    if (!date.success) throw new HolderReplayError("invalid_request");

    return read(
      selection,
      accessToken,
      ({ mappingId, stakeholderId, objects, stakeholderOcfId, signal }) => {
        signal.throwIfAborted();
        const table = buildCapTable(
          objects,
          date.data,
          "include-available-reserves",
        );
        if (!table.ok) throw new HolderReplayError("unavailable");
        signal.throwIfAborted();
        return {
          mappingId,
          stakeholderId,
          ...projectHolder(table.value, stakeholderOcfId),
        };
      },
      cancellation,
    );
  };
}
