import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { vaultDownload, VaultError } from "../vault";
import {
  holderSelectionInput,
  readHolderBinding,
  requireOriginalHolderSession,
  verifyHolderSession,
  type HolderActivity,
  type HolderSelection,
} from "./holder-authority";
import { HolderMappingError } from "./holder-mapping-transport";
import {
  holderInstrumentConfirmationBytes,
  postHolderInstrumentWorker,
} from "./transport";

const deadlineMs = 30_000;
const uuid = holderSelectionInput.shape.company_id;
const referenceSchema = z.strictObject({
  issuance_row_id: uuid,
  security_id: z.string().min(1).max(16_384),
  document_id: uuid,
  document_version_id: uuid,
});
const receiptSchema = z.strictObject({
  company_id: uuid,
  recipient_id: uuid,
  membership_id: uuid,
  membership_updated_at: holderSelectionInput.shape.membership_updated_at,
  mapping_id: uuid,
  stakeholder_id: uuid,
  references: z.array(referenceSchema).max(5_000),
});
const vaultPayload = z.strictObject({ documentId: uuid, versionId: uuid });

type Reference = z.infer<typeof referenceSchema>;
type Binding = Awaited<ReturnType<typeof readHolderBinding>>;
type Connection = Awaited<ReturnType<typeof verifyHolderSession>>;

const messages = {
  invalid_request: "The holder instrument request is invalid.",
  unauthenticated: "Sign in to access holder instruments.",
  forbidden: "Holder instrument access was denied.",
  unavailable: "Holder instruments are unavailable.",
  cancelled: "The holder instrument request was cancelled.",
  timeout: "The holder instrument request timed out.",
} as const;

export class HolderInstrumentError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "HolderInstrumentError";
  }
}

async function runInstrumentRequest<T>(
  request: (activity: HolderActivity) => Promise<T>,
  cancellation?: AbortSignal,
) {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout.signal])
    : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  let onAbort: (() => void) | undefined;
  const check = () => {
    if (performance.now() >= deadline) timeout.abort();
    signal.throwIfAborted();
  };

  try {
    check();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error());
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      request({ signal, check }),
    ]);
    check();
    return result;
  } catch (error) {
    if (timeout.signal.aborted || performance.now() >= deadline)
      throw new HolderInstrumentError("timeout");
    if (cancellation?.aborted) throw new HolderInstrumentError("cancelled");
    if (error instanceof HolderInstrumentError) throw error;
    if (
      (error instanceof HolderMappingError || error instanceof VaultError) &&
      (error.code === "unauthenticated" || error.code === "forbidden")
    ) {
      throw new HolderInstrumentError(error.code);
    }
    throw new HolderInstrumentError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function parseSelection(input: unknown) {
  const parsed = holderSelectionInput.safeParse(input);
  if (!parsed.success) throw new HolderInstrumentError("invalid_request");
  return parsed.data;
}

function requireActiveSession(
  connection: Connection,
  activity: HolderActivity,
) {
  activity.check();
  if (connection.expiry <= Date.now())
    throw new HolderInstrumentError("unauthenticated");
}

async function recheckBinding(
  selection: HolderSelection,
  original: Connection,
  binding: Binding,
  activity: HolderActivity,
) {
  const current = await verifyHolderSession(selection, activity);
  requireOriginalHolderSession(original, current);
  const live = await readHolderBinding(selection, current, activity);
  if (
    live.mapping_id !== binding.mapping_id ||
    live.stakeholder_id !== binding.stakeholder_id
  ) {
    throw new HolderInstrumentError("forbidden");
  }
}

function validateReferences(references: Reference[]) {
  const issuances = new Set<string>();
  const securities = new Set<string>();
  const versions = new Map<string, string>();
  for (const ref of references) {
    const document = versions.get(ref.document_version_id);
    if (
      issuances.has(ref.issuance_row_id) ||
      securities.has(ref.security_id) ||
      (document !== undefined && document !== ref.document_id)
    ) {
      throw new HolderInstrumentError("unavailable");
    }
    issuances.add(ref.issuance_row_id);
    securities.add(ref.security_id);
    versions.set(ref.document_version_id, ref.document_id);
  }
}

async function readReceipt(
  selection: HolderSelection,
  original: Connection,
  binding: Binding,
  activity: HolderActivity,
  reference?: Reference,
) {
  const body = Buffer.from(
    JSON.stringify(reference ? { ...selection, reference } : selection),
  );
  if (body.length > (reference ? holderInstrumentConfirmationBytes : 1024))
    throw new HolderInstrumentError("invalid_request");

  requireActiveSession(original, activity);
  const bytes = await postHolderInstrumentWorker(
    reference ? "confirm" : "list",
    original.bearer,
    body,
    activity.signal,
  );
  requireActiveSession(original, activity);
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) throw new HolderInstrumentError("unavailable");
  const parsed = receiptSchema.safeParse(decoded.value);
  if (!parsed.success) throw new HolderInstrumentError("unavailable");

  const receipt = parsed.data;
  if (
    receipt.company_id !== selection.company_id ||
    receipt.recipient_id !== selection.actor_id ||
    receipt.membership_id !== selection.membership_id ||
    receipt.membership_updated_at !== selection.membership_updated_at ||
    receipt.mapping_id !== binding.mapping_id ||
    receipt.stakeholder_id !== binding.stakeholder_id
  ) {
    throw new HolderInstrumentError("unavailable");
  }
  if (reference) {
    const [confirmed] = receipt.references;
    if (
      receipt.references.length !== 1 ||
      confirmed.issuance_row_id !== reference.issuance_row_id ||
      confirmed.security_id !== reference.security_id ||
      confirmed.document_id !== reference.document_id ||
      confirmed.document_version_id !== reference.document_version_id
    ) {
      throw new HolderInstrumentError("unavailable");
    }
  } else {
    validateReferences(receipt.references);
  }
  requireActiveSession(original, activity);
  return receipt.references;
}

/** Keep the discovery result on the server and expose only its opaque choices. */
export function listHolderInstrumentChoices(
  input: unknown,
  cancellation?: AbortSignal,
) {
  return runInstrumentRequest(async (activity) => {
    const selection = parseSelection(input);
    const original = await verifyHolderSession(selection, activity);
    const binding = await readHolderBinding(selection, original, activity);
    const references = await readReceipt(
      selection,
      original,
      binding,
      activity,
    );
    await recheckBinding(selection, original, binding, activity);

    const byChoice = new Map<string, Reference>(
      references.map((reference) => [randomUUID(), reference] as const),
    );
    const releaseSession = await verifyHolderSession(selection, activity);
    requireOriginalHolderSession(original, releaseSession);
    requireActiveSession(original, activity);

    function download(
      input: unknown,
      choice: unknown,
      cancellation?: AbortSignal,
    ) {
      return runInstrumentRequest(async (activity) => {
        const current = parseSelection(input);
        const selected = uuid.safeParse(choice);
        if (!selected.success)
          throw new HolderInstrumentError("invalid_request");
        const reference = byChoice.get(selected.data);
        if (
          !reference ||
          current.company_id !== selection.company_id ||
          current.actor_id !== selection.actor_id ||
          current.membership_id !== selection.membership_id ||
          current.membership_updated_at !== selection.membership_updated_at
        ) {
          throw new HolderInstrumentError("forbidden");
        }

        requireActiveSession(original, activity);
        await recheckBinding(selection, original, binding, activity);
        await readReceipt(selection, original, binding, activity, reference);
        requireActiveSession(original, activity);
        const bytes = await vaultDownload(
          {
            documentId: reference.document_id,
            versionId: reference.document_version_id,
          },
          vaultPayload,
          {
            signal: activity.signal,
            expectedCompanyId: selection.company_id,
            expectedUserId: selection.actor_id,
            expectedBearer: original.bearer,
          },
        );

        try {
          requireActiveSession(original, activity);
          if (!bytes.byteLength) throw new HolderInstrumentError("unavailable");
          await recheckBinding(selection, original, binding, activity);
          await readReceipt(selection, original, binding, activity, reference);
          const live = await verifyHolderSession(selection, activity);
          requireOriginalHolderSession(original, live);
          requireActiveSession(original, activity);
          return bytes;
        } catch (error) {
          bytes.fill(0);
          throw error;
        }
      }, cancellation);
    }

    return {
      choices: [...byChoice.keys()],
      expiresAt: original.expiry,
      download,
    };
  }, cancellation);
}
