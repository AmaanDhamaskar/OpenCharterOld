import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { buildNativeIssuanceBytes } from "./issuance-builders";
import {
  actor,
  cutoff,
  draft,
  encode,
  fixture,
  holder,
  issuer,
  option,
  records,
  rsa,
  snapshot,
  terms,
  uuid,
  type Context,
} from "./pending-grant-signing-source.fixture";
import { preparePendingGrantSigningSource } from "./pending-grant-signing-source";

vi.mock("server-only", () => ({}));

type Payload = Context["current"]["snapshot"]["objects"][number]["payload"];

function check(request: unknown, context: Context) {
  const result = preparePendingGrantSigningSource(request, context);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.code);
  return result.value;
}

it.each([
  [
    option,
    {
      object_type: "TX_EQUITY_COMPENSATION_ISSUANCE",
      compensation_type: "OPTION",
    },
  ],
  [rsa, { object_type: "TX_STOCK_ISSUANCE", issuance_type: "RSA" }],
] as const)(
  "preserves the exact native bytes and provenance for %#",
  (issuance, fields) => {
    const { request, context } = fixture(issuance);
    const before = structuredClone(context);
    const result = check(request, context);
    const expected = buildNativeIssuanceBytes(
      context.current.snapshot,
      "2024-03-01",
      request.draftBytes,
    );
    expect(result.nativeSourceBytes).toEqual(expected);
    const price =
      issuance.kind === "option"
        ? { exercise_price: issuance.exercise_price }
        : { share_price: issuance.share_price };
    const source = JSON.parse(
      new TextDecoder().decode(result.nativeSourceBytes),
    );
    expect(source).toMatchObject([
      { ...fields, ...price, quantity: terms.quantity },
    ]);
    expect(result.kind).toBe("pending-equity-grant");
    expect(result.evidence).toEqual(request.evidence);
    expect(result.proposer).toEqual(actor);
    expect(result.binding).toEqual({
      grantId: request.grantId,
      grantRevisionId: request.grantRevisionId,
      grantRevisionNumber: request.grantRevisionNumber,
      ledgerRevision: actor.revision,
      cutoff,
      sourceReviewer: {
        userId: actor.userId,
        membershipId: actor.membershipId,
        membershipUpdatedAt: actor.membershipUpdatedAt,
      },
      transactionId: issuance.id,
      securityId: issuance.security_id,
      issuerId: issuer.id,
      stakeholderId: holder.id,
      stakeholderRowId: uuid(101),
      nativeSourceSha256: createHash("sha256").update(expected).digest("hex"),
      sources: {
        instrument: { documentId: uuid(20), documentVersionId: uuid(21) },
        corporateConsent: { documentId: uuid(22), documentVersionId: uuid(23) },
      },
    });
    expect(context).toEqual(before);
  },
);

it("binds exact decimals and keeps UUID and OCF namespaces distinct", () => {
  const initial = fixture({ ...option, security_id: uuid(101) });
  const first = check(initial.request, initial.context);
  const changed = fixture({
    ...option,
    security_id: uuid(101),
    exercise_price: { ...option.exercise_price, amount: "0.125" },
  });
  const second = check(changed.request, changed.context);
  expect(first.binding.securityId).toBe(first.binding.stakeholderRowId);
  expect(second.nativeSourceBytes).not.toEqual(first.nativeSourceBytes);
  expect(second.binding.nativeSourceSha256).not.toBe(
    first.binding.nativeSourceSha256,
  );
});

it("checks both grants, the tenant, revision and cutoff", () => {
  const { request, context } = fixture();
  const changed = { ok: false, code: "changed" };
  for (const grant of [
    { ...actor, companyId: uuid(9) },
    { ...actor, userId: uuid(9) },
    { ...actor, membershipId: uuid(9) },
    { ...actor, membershipUpdatedAt: "2024-02-29T00:00:00.987655+00:00" },
    { ...actor, role: "member" as const },
    { ...actor, workspaceScopes: ["equity" as const] },
    { ...actor, revision: "2" },
  ]) {
    const original = { ...context.original, selection: grant };
    const current = { ...context.current, selection: grant };
    expect(
      preparePendingGrantSigningSource(request, { ...context, original }),
    ).toEqual(changed);
    expect(
      preparePendingGrantSigningSource(request, { ...context, current }),
    ).toEqual(changed);
  }
  const crossed = { ...request, companyId: uuid(9) };
  expect(preparePendingGrantSigningSource(crossed, context)).toEqual(changed);
  expect(
    preparePendingGrantSigningSource(
      { ...request, cutoff: "2024-03-01T10:10:11.123457Z" },
      context,
    ),
  ).toEqual(changed);
  const current = {
    ...context.current,
    snapshot: { ...context.current.snapshot, revision: "2" },
  };
  expect(
    preparePendingGrantSigningSource(request, { ...context, current }),
  ).toEqual(changed);
  const draftBytes = encode({
    companyId: uuid(9),
    revision: "1",
    issuances: [option],
    financings: [],
  });
  expect(
    preparePendingGrantSigningSource({ ...request, draftBytes }, context),
  ).toEqual(changed);
});

it("requires an admin or an Equity-scoped member", () => {
  const { request, context } = fixture();
  for (const [role, workspaceScopes, canPrepare] of [
    ["member", ["equity"], true],
    ["member", [], false],
    ["counsel", ["equity"], false],
    ["finance", ["equity"], false],
    ["advisor", ["fundraising"], false],
  ] as const) {
    const selection = { ...actor, role, workspaceScopes: [...workspaceScopes] };
    const result = preparePendingGrantSigningSource(
      { ...request, proposer: selection },
      {
        ...context,
        original: { ...context.original, selection },
        current: { ...context.current, selection },
      },
    );
    if (canPrepare) expect(result.ok).toBe(true);
    else expect(result).toEqual({ ok: false, code: "forbidden" });
  }
});

it("requires separate, ordered evidence from both reads", () => {
  const { request, context } = fixture();
  const [instrument, consent] = request.evidence;
  const invalidEvidence = { ok: false, code: "invalid_evidence" };
  for (const evidence of [
    [instrument, { ...consent, transaction_id: "another-transaction" }],
    [instrument, { ...consent, document_id: instrument.document_id }],
    [
      instrument,
      { ...consent, document_version_id: instrument.document_version_id },
    ],
  ]) {
    expect(
      preparePendingGrantSigningSource({ ...request, evidence }, context),
    ).toEqual(invalidEvidence);
  }
  for (const evidence of [[consent, instrument], [instrument], []]) {
    expect(
      preparePendingGrantSigningSource({ ...request, evidence }, context),
    ).toEqual({
      ok: false,
      code: "invalid_request",
    });
  }

  for (const read of ["original", "current"] as const) {
    const [instrumentRead, consentRead] = context[read].sources;
    for (const sources of [
      [instrumentRead],
      [consentRead, instrumentRead],
      [{ ...instrumentRead, privileged: true }, consentRead],
      [instrumentRead, { ...consentRead, company_id: uuid(9) }],
      [instrumentRead, { ...consentRead, document_version_id: uuid(99) }],
      [{ ...instrumentRead, workspace_scope: "legal" }, consentRead],
    ]) {
      const crossed = {
        ...context,
        [read]: { ...context[read], sources },
      } as Context;
      expect(preparePendingGrantSigningSource(request, crossed)).toEqual(
        invalidEvidence,
      );
    }
  }
});

it("rejects other batches, reconstructed OCF and lossy amounts", () => {
  const { request, context } = fixture();
  expect(
    preparePendingGrantSigningSource({ ...request, action: "submit" }, context),
  ).toEqual({
    ok: false,
    code: "invalid_request",
  });
  const native = buildNativeIssuanceBytes(
    context.current.snapshot,
    "2024-03-01",
    request.draftBytes,
  );
  for (const draftBytes of [
    native,
    draft([{ ...rsa, kind: "common" }]),
    draft([option, rsa]),
    draft(
      [option],
      [
        {
          id: "closing",
          name: "Fictional Closing",
          date: option.date,
          issuance_ids: [option.id],
        },
      ],
    ),
    draft([{ ...option, exercise_price: { amount: 0.125, currency: "USD" } }]),
    draft([{ ...option, date: "2024-03-02" }]),
    draft([{ ...rsa, resulting_security_ids: ["replacement"] }]),
  ]) {
    expect(
      preparePendingGrantSigningSource({ ...request, draftBytes }, context),
    ).toEqual({
      ok: false,
      code: "invalid_issuance",
    });
  }
});

it("rejects missing references, invalid OCF and retained collisions", () => {
  const { request, context } = fixture();
  const native = buildNativeIssuanceBytes(
    context.current.snapshot,
    "2024-03-01",
    request.draftBytes,
  );
  const [posted] = JSON.parse(new TextDecoder().decode(native)) as Payload[];
  for (const payloads of [
    records.filter(({ id }) => id !== holder.id),
    records.filter(({ id }) => id !== "common"),
    records.filter(({ id }) => id !== "plan"),
    records.filter(({ id }) => id !== "cliff"),
    [{ ...issuer, legal_name: 123 }, ...records.slice(1)],
    [...records, posted],
    [...records, { ...posted, id: "previous-transaction" }],
    [...records, { ...holder, id: terms.security_id }],
  ]) {
    const current = { ...context.current, snapshot: snapshot(payloads) };
    expect(
      preparePendingGrantSigningSource(request, { ...context, current }),
    ).toEqual({
      ok: false,
      code: "invalid_issuance",
    });
  }
});

it("rejects a valid issuance when preview exceeds reader capacity", () => {
  const { request, context } = fixture();
  const extra = Array.from({ length: 5000 - records.length }, (_, index) => ({
    ...holder,
    id: "fixture-" + index,
  }));
  const current = {
    ...context.current,
    snapshot: snapshot([...records, ...extra]),
  };
  expect(
    preparePendingGrantSigningSource(request, { ...context, current }),
  ).toEqual({
    ok: false,
    code: "invalid_preview",
  });
});
