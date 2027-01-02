// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  readData,
  reviewUuidSchema,
  snapshot,
} from "../review-commitment-projections.ts";
import {
  certificateCheckpoint,
  snapshotChangeEvidence,
} from "./certificate-change-evidence.ts";
import { sameScope } from "./certificate-change-history.ts";
import { checkControlClock, checkIssuerClocks } from "./clock-bounds.ts";
import {
  checkGrantSealAuthority,
  grantSealProfile,
} from "./grant-seal-authority.ts";
import {
  certificateScope,
  checkSealSelection,
  type IndependentSealSelection,
  type StandardSealManifest,
} from "./standard-seal-evidence.ts";
import {
  readCheckedGrantSealManifest,
  readCheckedStandardSealManifest,
  sealDigest,
  sealTimeMs,
} from "./standard-seal-manifest.ts";

const uuid = reviewUuidSchema.refine(
  (value) => value !== "00000000-0000-0000-0000-000000000000",
);
const phase = z.enum([
  "claim-slot",
  "issue-slot",
  "recover-slot",
  "stage-slot",
  "authorize-assembly",
  "open-assembly-slot",
  "release-assembly",
  "prepare-publication",
  "commit-publication",
  "handoff-publication",
]);
const slotPhases = new Set<string>([
  "claim-slot",
  "issue-slot",
  "recover-slot",
  "stage-slot",
  "open-assembly-slot",
]);
const requestSchema = z.strictObject({
  scope: certificateScope,
  purpose: z.literal("standard-document-seal"),
  attemptId: uuid,
  manifestSha256: sealDigest,
  operationId: uuid,
  supervisorEpoch: uuid,
  phase,
  slot: z.int().min(1).max(pdfProcessingLimits.documents).nullable(),
  transactionId: uuid.nullable(),
});
const grantRequestSchema = requestSchema.extend({
  profile: grantSealProfile,
  sealOperationId: uuid,
});
const certificateBinding = {
  generation: certificateCheckpoint.shape.generation,
  certificateVersion: certificateCheckpoint.shape.active.unwrap().shape.version,
  leafPinSha256: sealDigest,
  serviceId: uuid,
  serviceVersionId: uuid,
};
const authorization = requestSchema.extend(certificateBinding);
const grantAuthorization = grantRequestSchema.extend(certificateBinding);
const admissionSchema = z.strictObject({
  binding: authorization,
  admissionId: uuid,
  state: z.literal("open"),
  issuedAtMs: sealTimeMs,
  expiresAtMs: sealTimeMs,
});
const permitSchema = z.strictObject({
  binding: authorization.extend({
    phase: z.literal("commit-publication"),
    transactionId: uuid,
  }),
  permitId: uuid,
  admissionId: uuid,
  issuedAtMs: sealTimeMs,
  expiresAtMs: sealTimeMs,
});
const grantAdmission = admissionSchema.extend({ binding: grantAuthorization });
const grantPermit = permitSchema.extend({
  binding: grantAuthorization.extend({
    phase: z.literal("commit-publication"),
    transactionId: uuid,
  }),
});
type Authorization = Readonly<
  Omit<z.infer<typeof authorization>, "scope"> & {
    scope: Readonly<z.infer<typeof certificateScope>>;
  }
>;
type GrantAuthorization = Authorization &
  Readonly<
    Pick<z.infer<typeof grantAuthorization>, "profile" | "sealOperationId">
  >;
type Admission = z.infer<typeof admissionSchema>;
type GrantWindow = NonNullable<ReturnType<typeof checkGrantSealAuthority>>;
type Guard = Readonly<{ admission: unknown; permit: unknown; clocks: unknown }>;
type GrantGuard = Guard & Readonly<{ grantAuthority: unknown }>;
type Dispatch<G extends Guard> = (
  use: (guard: G) => Promise<void>,
) => Promise<void>;

type Adapters<
  A extends Authorization = Authorization,
  G extends Guard = Guard,
> = Readonly<{
  policy: Readonly<{
    runtimeSha256: string;
    policySha256: string;
    maximumSelectionAgeMs: number;
    controlClock: unknown;
    issuerClock: unknown;
  }>;
  readPrimary: (expected: A) => Promise<unknown>;
  readIndependent: (expected: A) => Promise<IndependentSealSelection>;
  /** Own the original admission from entry through dispatch and definitive settlement. */
  withAdmission: (
    original: object,
    commitPermit: object | null,
    expected: A,
    run: (admission: unknown, dispatch: Dispatch<G>) => Promise<void>,
  ) => Promise<"settled" | "blocked">;
}>;

function requireGate(condition: boolean): asserts condition {
  if (!condition) throw new Error("Standard seal operation denied.");
}

function checkAdmission(
  input: unknown,
  expected: Authorization,
  freeze: StandardSealManifest["freeze"],
) {
  const schema = "profile" in expected ? grantAdmission : admissionSchema;
  const checked = schema.parse(snapshot(input));
  requireGate(
    JSON.stringify(checked.binding) === JSON.stringify(expected) &&
      checked.issuedAtMs >= freeze.issuedAtMs &&
      checked.issuedAtMs < checked.expiresAtMs &&
      checked.expiresAtMs <= freeze.expiresAtMs,
  );
  return checked;
}

function checkTime(
  manifest: StandardSealManifest,
  admission: Admission,
  permitInput: unknown,
  observedAt: readonly [number, number],
  clocks: unknown,
  policy: Adapters["policy"],
  grantWindow: ReturnType<typeof checkGrantSealAuthority> | undefined,
) {
  const { phase: action } = admission.binding;
  let starts = admission.issuedAtMs;
  let expires = admission.expiresAtMs;
  if (action === "commit-publication") {
    const schema = "profile" in admission.binding ? grantPermit : permitSchema;
    const permit = schema.parse(snapshot(permitInput));
    requireGate(
      JSON.stringify(permit.binding) === JSON.stringify(admission.binding) &&
        permit.admissionId === admission.admissionId &&
        permit.permitId !== admission.admissionId &&
        permit.issuedAtMs >= starts &&
        permit.issuedAtMs < permit.expiresAtMs &&
        permit.expiresAtMs <= expires,
    );
    starts = permit.issuedAtMs;
    expires = permit.expiresAtMs;
  } else {
    requireGate(permitInput === null);
  }
  const maximumAge = z
    .int()
    .min(1)
    .max(15 * 60 * 1_000)
    .parse(policy.maximumSelectionAgeMs);
  const { windows } = manifest.qualification;
  if (grantWindow) {
    starts = Math.max(starts, grantWindow.notBeforeMs);
    expires = Math.min(
      expires,
      grantWindow.notAfterMs,
      grantWindow.observedAtMs + maximumAge,
    );
  }
  const window = {
    notBeforeMs: Math.max(
      starts,
      ...observedAt,
      ...windows.map(
        ({ notBeforeSeconds }) => Number(notBeforeSeconds) * 1_000,
      ),
    ).toString(),
    notAfterMs: Math.min(
      expires,
      ...observedAt.map((instant) => instant + maximumAge),
      ...windows.map(({ notAfterSeconds }) => Number(notAfterSeconds) * 1_000),
    ).toString(),
  };
  if (action === "issue-slot") {
    checkIssuerClocks(policy.issuerClock, clocks, window, windows);
  } else {
    checkControlClock(policy.controlClock, clocks, window);
  }
}

function bindSelection(
  manifest: StandardSealManifest | null,
  wanted: z.infer<typeof requestSchema>,
  permit: object | null,
) {
  const active = manifest?.certificate.active;
  requireGate(
    manifest !== null &&
      !!active &&
      sameScope(wanted.scope, manifest.certificate.scope) &&
      wanted.attemptId === manifest.freeze.attemptId &&
      wanted.manifestSha256 === manifest.manifestSha256 &&
      (slotPhases.has(wanted.phase)
        ? wanted.slot !== null && manifest.slots.includes(wanted.slot)
        : wanted.slot === null) &&
      (wanted.phase === "commit-publication"
        ? permit != null && wanted.transactionId !== null
        : permit === null && wanted.transactionId === null),
  );
  return {
    generation: manifest.certificate.generation,
    certificateVersion: active.version,
    leafPinSha256: active.leafPinSha256,
    serviceId: manifest.freeze.service.serviceId,
    serviceVersionId: manifest.freeze.service.serviceVersionId,
  };
}

async function runSealPhase<A extends Authorization, G extends Guard>(
  manifest: StandardSealManifest,
  expected: A,
  admission: object,
  permit: object | null,
  adapters: Adapters<A, G>,
  operate: (expected: A) => void | Promise<void>,
  checkGrant?: (guard: G) => ReturnType<typeof checkGrantSealAuthority>,
  onGrantApproval?: (window: GrantWindow) => void,
): Promise<true | null> {
  let entered = false;
  let dispatched = false;
  let completed = false;
  let accepting = true;
  try {
    Object.freeze(expected);
    Object.freeze(expected.scope);
    const settled = await adapters.withAdmission(
      admission,
      permit,
      expected,
      async (projection, dispatch) => {
        requireGate(accepting && !entered);
        entered = true;
        const initial = checkAdmission(projection, expected, manifest.freeze);
        const primary = snapshotChangeEvidence(
          await adapters.readPrimary(expected),
        );
        const independent = await adapters.readIndependent(expected);
        const observedAt = checkSealSelection(
          manifest,
          primary,
          independent,
          adapters.policy,
        );
        requireGate(observedAt !== null);
        await dispatch(async (guard) => {
          requireGate(accepting && !dispatched);
          dispatched = true;
          const current = checkAdmission(
            guard.admission,
            expected,
            manifest.freeze,
          );
          requireGate(JSON.stringify(current) === JSON.stringify(initial));
          const window = checkGrant?.(guard);
          requireGate(window !== null);
          checkTime(
            manifest,
            current,
            guard.permit,
            observedAt,
            guard.clocks,
            adapters.policy,
            window,
          );
          if (window) onGrantApproval?.(window);
          await operate(expected);
          completed = true;
        });
      },
    );
    return settled === "settled" && completed ? true : null;
  } finally {
    accepting = false;
  }
}

/** Run one private v1 phase in its authenticated dispatch and settlement. */
export async function runStandardSealPhase(
  handle: unknown,
  request: unknown,
  admission: object,
  permit: object | null,
  adapters: Adapters,
  operate: (expected: Authorization) => void | Promise<void>,
): Promise<true | null> {
  try {
    const manifest = readCheckedStandardSealManifest(handle);
    if (!manifest) return null;
    const wanted = requestSchema.parse(snapshot(request));
    const expected = authorization.parse({
      ...wanted,
      ...bindSelection(manifest, wanted, permit),
    });
    return await runSealPhase(
      manifest,
      expected,
      admission,
      permit,
      adapters,
      operate,
    );
  } catch {
    // No state, permit, adapter or measurement diagnostics leave the gate.
    return null;
  }
}

/** Require a compatible v2 handle and current human approval at dispatch. */
export async function runGrantSealPhase(
  handle: unknown,
  request: unknown,
  admission: object,
  permit: object | null,
  adapters: Adapters<GrantAuthorization, GrantGuard>,
  operate: (expected: GrantAuthorization) => void | Promise<void>,
  onApproval?: (window: GrantWindow) => void,
): Promise<true | null> {
  try {
    const manifest = readCheckedGrantSealManifest(handle);
    if (!manifest) return null;
    const wanted = grantRequestSchema.parse(snapshot(request));
    requireGate(wanted.profile === manifest.grant.profile);
    const expected = grantAuthorization.parse({
      ...wanted,
      ...bindSelection(manifest, wanted, permit),
    });
    return await runSealPhase(
      manifest,
      expected,
      admission,
      permit,
      adapters,
      operate,
      (guard) =>
        checkGrantSealAuthority(
          manifest,
          expected,
          readData(guard, "grantAuthority"),
        ),
      onApproval,
    );
  } catch {
    // Use the same fixed denial for any grant evidence or adapter failure.
    return null;
  }
}
