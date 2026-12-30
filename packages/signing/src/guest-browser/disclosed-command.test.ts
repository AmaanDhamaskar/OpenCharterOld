// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import {
  fixture,
  instant,
  storedReview,
} from "../review-commitment.fixture.ts";
import {
  authority,
  origin,
  sessionCommandFixture,
  sessionCookie,
} from "./session-command.fixture.ts";

const verifiedAt = Date.parse(instant);
const checkedAt = verifiedAt + 1_000;
const responseExpiresAt = checkedAt + 20_000;
const documents = ["preview", "download"] as const;
type DocumentCommand = (typeof documents)[number];
type DisclosedCommand = DocumentCommand | "consent";

function requireResult<T>(value: T | undefined | null): T {
  if (value == null) throw new Error("Expected a synthetic result.");
  return value;
}

function disclosedFixture(review = fixture()) {
  const { companyId, envelopeId, reviewRevisionId } = review.review;
  const { assignmentId } = review.assignment.assignments[0];
  const f = sessionCommandFixture(
    review.envelope.purpose === "signing" ? "sign" : "view",
    { companyId, envelopeId, reviewRevisionId, assignmentId, verifiedAt },
  );
  const opened = f.broker.readGuestCommand(f.request("open-notice"), checkedAt);
  if (opened?.command !== "open-notice") {
    throw new Error("Expected a synthetic notice request.");
  }
  const current = {
    locked: { checkedAt, state: f.live, durable: f.stored },
    review,
    storedReview: storedReview(review),
    history: { journalCount: 0, signatures: [] },
    access: {
      scope: f.scope,
      expiresAt: review.terms.expiresAt,
      checkedAt: new Date(checkedAt).toISOString().replace("Z", "456Z"),
    },
  };
  const operationId = randomUUID();
  const signal = new AbortController().signal;
  const holder = requireResult(
    f.worker.notice.prepare(
      opened.request,
      current,
      operationId,
      checkedAt,
      responseExpiresAt,
      signal,
    ),
  );
  const receipt = { operationId, verifiers: holder.verifiers };
  const presentation = requireResult(
    holder.takeTransient(receipt, current, checkedAt),
  );

  function request(
    command: DisclosedCommand,
    proof: string,
    raw = command === "consent" ? consentBody() : documentBody(1),
    fields = [f.cookie],
  ) {
    const input = f.request("open-notice", raw, fields);
    input.path = "/signing/guest/" + command;
    input.headers["x-opencharter-csrf"] = [proof];
    return input;
  }

  function documentBody(ordinal: number) {
    return JSON.stringify({ flowId: f.flowId, ordinal });
  }

  function consentBody() {
    return JSON.stringify({ flowId: f.flowId, version: 1, accepted: true });
  }

  function read(input: ReturnType<typeof request>) {
    const handoff = f.broker.readGuestCommand(input, checkedAt);
    if (
      handoff?.command !== "preview" &&
      handoff?.command !== "download" &&
      handoff?.command !== "consent"
    ) {
      throw new Error("Expected a syntactically valid disclosed command.");
    }
    return handoff;
  }

  function verify(handoff: ReturnType<typeof read>, committed: unknown) {
    const target =
      handoff.command === "consent"
        ? { command: handoff.command }
        : { command: handoff.command, ordinal: handoff.ordinal };
    return f.worker.notice.verify(
      committed,
      current,
      handoff.request,
      target,
      checkedAt,
      signal,
    );
  }

  return {
    ...f,
    ...presentation,
    receipt,
    request,
    read,
    verify,
    consentBody,
    documentBody,
  };
}

beforeEach(() => {
  vi.stubEnv(
    "APP_SIGNING_GUEST_LANDING_KEY",
    Buffer.alloc(32, 1).toString("base64"),
  );
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 3).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

describe("disclosed guest browser commands", () => {
  it.each(["standard", "sealed"] as const)(
    "hands each %s signing command to T229 using the observed proof",
    (mode) => {
      const f = disclosedFixture(fixture(mode));
      const other = sessionCommandFixture();
      const selection = [
        ...documents.map((command) => ({
          command,
          proof: requireResult(f.proofs.documents[0][command]),
        })),
        { command: "consent", proof: requireResult(f.proofs.consent) } as const,
      ];
      for (const { command, proof } of selection) {
        const input = f.request(command, proof, undefined, [
          "theme=dark; " + other.pendingCookie,
          f.cookie + "; " + other.cookie,
        ]);
        input.body = Buffer.concat([Buffer.from("x"), input.body]).subarray(1);
        const handoff = f.read(input);

        input.body.fill(0);
        input.path = "/signing/guest/logout";
        input.headers.cookie.fill("theme=light");
        input.headers["x-opencharter-csrf"].fill(f.pending.proof);
        input.headers["x-opencharter-guest-tab"].fill(f.pending.tab);

        expect(handoff.command).toBe(command);
        expect(Object.isFrozen(handoff)).toBe(true);
        expect(Object.isFrozen(handoff.request)).toBe(true);
        if (handoff.command === "consent") {
          expect(Object.keys(handoff).sort()).toEqual([
            "accepted",
            "command",
            "request",
            "version",
          ]);
          expect(handoff.version).toBe(1);
          expect(handoff.accepted).toBe(true);
        } else {
          expect(Object.keys(handoff).sort()).toEqual([
            "command",
            "ordinal",
            "request",
          ]);
          expect(handoff.ordinal).toBe(1);
        }
        expect(Object.keys(handoff.request).sort()).toEqual([
          "cookie",
          "flowId",
          "origin",
          "proof",
          "tab",
        ]);
        expect(handoff.request.cookie === f.credential).toBe(true);
        expect(handoff.request.origin === origin).toBe(true);
        expect(handoff.request.flowId === f.flowId).toBe(true);
        expect(handoff.request.tab === f.tab.proof).toBe(true);
        expect(handoff.request.proof === proof).toBe(true);
        expect(f.verify(handoff, undefined)).toBe(false);
        expect(f.verify(handoff, f.receipt)).toBe(true);
      }
    },
  );

  it("leaves preview-only and signer-only authority to the worker", () => {
    const review = fixture("standard", "secure-send");
    const { grants, review: grantReview } = review.assignment;
    grants[0].access = "preview-only";
    grantReview.grants[0].access = "preview-only";
    const viewer = disclosedFixture(review);
    const signer = disclosedFixture();
    const signerConsent = requireResult(signer.proofs.consent);
    const first = viewer.proofs.documents[0].preview;
    const second = requireResult(viewer.proofs.documents[1].download);
    expect(viewer.proofs.consent === null).toBe(true);
    expect(viewer.proofs.documents[0].download === null).toBe(true);

    for (const [command, proof, ordinal, authorized] of [
      ["preview", first, 1, true],
      ["download", second, 2, true],
      ["download", first, 1, false],
      ["download", second, 1, false],
      ["preview", first, 2, false],
      ["consent", signerConsent, 1, false],
    ] as const) {
      const raw =
        command === "consent"
          ? viewer.consentBody()
          : viewer.documentBody(ordinal);
      const handoff = viewer.read(viewer.request(command, proof, raw));
      expect(viewer.verify(handoff, viewer.receipt)).toBe(authorized);
    }
  });

  it("matches the original notice, session, tab and command proofs", () => {
    const f = disclosedFixture();
    const other = disclosedFixture();
    const proof = f.proofs.documents[0].preview;
    const input = f.request("preview", proof);
    const wrongTab = f.request("preview", proof);
    wrongTab.headers["x-opencharter-guest-tab"] = [other.tab.proof];

    for (const candidate of [
      f.request("download", proof),
      f.request("consent", proof),
      f.request("preview", f.tab.commands["open-notice"]),
      f.request("preview", f.pending.proof),
      f.request("preview", other.proofs.documents[0].preview),
      f.request("preview", proof, undefined, [
        sessionCookie(f.flowId, other.credential),
      ]),
      wrongTab,
    ]) {
      expect(f.verify(f.read(candidate), f.receipt)).toBe(false);
    }
    expect(f.verify(f.read(input), other.receipt)).toBe(false);
  });

  it.each(documents)("requires the exact bounded %s body", (command) => {
    const f = disclosedFixture();
    const proof = requireResult(f.proofs.documents[0][command]);
    const canonical = f.documentBody(1);
    const limit = pdfProcessingLimits.documents;
    const max = f.read(f.request(command, proof, f.documentBody(limit)));
    expect(max.command === command && max.ordinal === limit).toBe(true);
    expect(f.verify(max, f.receipt)).toBe(false);
    const invalidOrdinals = [
      "0",
      "-1",
      "01",
      "1.0",
      "1e0",
      '"1"',
      "null",
      "true",
      "9007199254740993",
      "9".repeat(128),
    ];
    for (const raw of [
      ...invalidOrdinals.map((ordinal) =>
        canonical.replace(":1}", ":" + ordinal + "}"),
      ),
      f.documentBody(pdfProcessingLimits.documents + 1),
      JSON.stringify({ ordinal: 1, flowId: f.flowId }),
      JSON.stringify({ flowId: f.flowId }),
      JSON.stringify({ flowId: f.flowId, challengeId: null }),
      f.consentBody(),
      canonical.replace('"ordinal"', '"ordi\\u006eal"'),
      canonical.replace("}", ',"ordinal":1}'),
      canonical.replace("}", ',"documentVersionId":"synthetic"}'),
      canonical.replace("}", ',"command":"consent"}'),
      canonical.replace('"ordinal":1', '"ordinal": 1'),
      "\ufeff" + canonical,
      canonical + "\n",
    ]) {
      const result = f.broker.readGuestCommand(
        f.request(command, proof, raw),
        checkedAt,
      );
      expect(result === undefined).toBe(true);
    }
  });

  it("requires explicit acceptance of the exact consent version", () => {
    const f = disclosedFixture();
    const proof = requireResult(f.proofs.consent);
    const canonical = f.consentBody();
    for (const raw of [
      f.documentBody(1),
      JSON.stringify({ flowId: f.flowId, version: 1 }),
      JSON.stringify({ flowId: f.flowId, accepted: true }),
      JSON.stringify({ flowId: f.flowId, accepted: true, version: 1 }),
      canonical.replace(":true", ":false"),
      canonical.replace(":true", ':"true"'),
      canonical.replace(":true", ":1"),
      canonical.replace(":true", ":null"),
      canonical.replace(":1,", ":0,"),
      canonical.replace(":1,", ":2,"),
      canonical.replace(":1,", ':"1",'),
      canonical.replace(":1,", ":1.0,"),
      canonical.replace(":1,", ":1e0,"),
      canonical.replace('"accepted"', '"accepte\\u0064"'),
      canonical.replace("}", ',"accepted":true}'),
      canonical.replace("}", ',"version":1}'),
      canonical.replace("}", ',"receiptId":"synthetic"}'),
      " " + canonical,
    ]) {
      const result = f.broker.readGuestCommand(
        f.request("consent", proof, raw),
        checkedAt,
      );
      expect(result === undefined).toBe(true);
    }
  });

  it.each([...documents, "consent"] as const)(
    "fails closed for ambiguous %s transport, credentials and routes",
    (command) => {
      const f = disclosedFixture();
      const other = sessionCommandFixture();
      const proof = requireResult(
        command === "consent"
          ? f.proofs.consent
          : f.proofs.documents[0][command],
      );
      const input = f.request(command, proof);
      const { headers, path } = input;
      const crossingPaths = [
        "/signing/guest/open-notice",
        "/signing/guest/start",
        "/signing/guest/logout",
        "/signing/guest/verify",
        "/signing/guest/resend",
        "/signing/guest/continue",
        "/signing/guest/redeem",
        "/signing/guest/release",
        "/signing/guest/signature",
      ];
      function withHeaders(overrides: Record<string, string[]>) {
        return { ...input, headers: { ...headers, ...overrides } };
      }

      for (const candidate of [
        ...crossingPaths.map((path) => ({ ...input, path })),
        { ...input, path: path + "?" },
        { ...input, method: "GET" },
        { ...input, redirected: true },
        { ...input, body: Buffer.from([0xff]) },
        { ...input, body: new Uint8Array(65_537) },
        withHeaders({ host: [authority, authority] }),
        withHeaders({ origin: [origin, origin] }),
        withHeaders({ origin: ["https://elsewhere.example.test"] }),
        withHeaders({ "sec-fetch-site": ["same-site"] }),
        withHeaders({ "content-type": ["application/json; charset=utf-8"] }),
        withHeaders({ "content-encoding": ["gzip"] }),
        withHeaders({ "transfer-encoding": ["chunked"] }),
        withHeaders({ "content-length": ["0" + input.body.length] }),
        withHeaders({ "content-length": [String(input.body.length + 1)] }),
        withHeaders({ "x-opencharter-csrf": [proof, proof] }),
        withHeaders({ "x-opencharter-csrf": [proof.slice(0, -1) + "_"] }),
        withHeaders({ "x-opencharter-guest-tab": [f.tab.proof, f.tab.proof] }),
        withHeaders({ cookie: [other.cookie] }),
        withHeaders({ cookie: [f.pendingCookie] }),
        withHeaders({ cookie: [f.cookie, f.pendingCookie] }),
        withHeaders({ cookie: [f.cookie, f.cookie] }),
      ]) {
        const result = f.broker.readGuestCommand(candidate, checkedAt);
        expect(result === undefined).toBe(true);
      }
    },
  );
});
