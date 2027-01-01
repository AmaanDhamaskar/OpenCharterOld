// SPDX-License-Identifier: AGPL-3.0-or-later

import { markedFixturePdf } from "./confidentiality-pdf.fixture.ts";
import {
  generateSealedKeyParameters,
  openSharedPdf,
  sealSharedPdf,
  type SealedKeyParameters,
  type SealedSharedPdfContext,
} from "./payloads.ts";
import {
  decodeSealedPdfFrame,
  encodeSealedPdfFrame,
} from "./shared-pdf-frame.ts";

export const fixturePdfBudget = 4_096;
export type FixtureArtifact = {
  context: Extract<
    SealedSharedPdfContext,
    { purpose: "document" | "normalized-pdf" }
  >;
  version: string;
  upload: string | null;
};
export type FixtureReceipt = FixtureArtifact & {
  parameters: SealedKeyParameters;
  frameSha256: string;
};
export type FixtureRequestObservation = {
  method: string;
  path: string;
  headers: string[];
  body: string;
  expected: boolean;
  status: number | null;
};

function fixtureHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function refused(
  payload: unknown,
  parameters: SealedKeyParameters,
  context: SealedSharedPdfContext,
  passphrase: string,
) {
  try {
    const plaintext = await openSharedPdf(
      passphrase,
      parameters,
      context,
      payload,
    );
    plaintext.fill(0);
    return false;
  } catch {
    return true;
  }
}

export async function uploadFixturePdf(passphrase: string, marker: string) {
  const plan = await fetch("/plan", { cache: "no-store" });
  if (!plan.ok) return false;
  const artifacts: FixtureArtifact[] = await plan.json();
  const parameters = generateSealedKeyParameters();
  const pdf = markedFixturePdf(marker);
  try {
    if (artifacts.length !== 2) return false;
    const frames = await Promise.all(
      artifacts.map(async ({ context, version }) => {
        const encrypted = await sealSharedPdf(
          passphrase,
          parameters,
          context,
          pdf,
        );
        const { frame, frameSha256 } = await encodeSealedPdfFrame(
          encrypted,
          context.purpose,
          fixturePdfBudget,
        );
        return { version, frame: fixtureHex(frame), frameSha256 };
      }),
    );
    const receipt = await fetch("/upload", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parameters, frames }),
    });
    return receipt.status === 204;
  } finally {
    pdf.fill(0);
  }
}

export async function openFixturePdfs(
  passphrase: string,
  marker: string,
  authorization: readonly FixtureArtifact[],
  receipts: readonly FixtureReceipt[],
  deniedVersion: string,
) {
  if (authorization.length !== 2 || receipts.length !== authorization.length) {
    return false;
  }

  const bindings = authorization.flatMap((artifact) => {
    const matches = receipts.filter(
      (receipt) => receipt.version === artifact.version,
    );
    if (matches.length !== 1) return [];
    const [receipt] = matches;
    const fields = Object.entries(artifact.context);
    if (
      receipt.upload !== artifact.upload ||
      !receipt.context ||
      Object.keys(receipt.context).length !== fields.length ||
      !fields.every(
        ([key, value]) =>
          Object.hasOwn(receipt.context, key) &&
          Reflect.get(receipt.context, key) === value,
      )
    ) {
      return [];
    }
    return [{ artifact, receipt }];
  });
  if (bindings.length !== authorization.length) return false;

  const expected = markedFixturePdf(marker);
  try {
    for (const { artifact, receipt } of bindings) {
      const { context, version } = artifact;
      const { parameters, frameSha256 } = receipt;
      const frameResponse = await fetch("/artifact", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slot: context.documentSlot, version }),
      });
      if (
        !frameResponse.ok ||
        frameResponse.headers.get("content-type") !==
          "application/octet-stream" ||
        frameResponse.headers.get("cache-control") !== "no-store"
      ) {
        return false;
      }

      const frame = new Uint8Array(await frameResponse.arrayBuffer());
      const { payload, frameSha256: actual } = await decodeSealedPdfFrame(
        frame,
        context.purpose,
        fixturePdfBudget,
      );
      if (actual !== frameSha256) return false;

      const opened = await openSharedPdf(
        passphrase,
        parameters,
        context,
        payload,
      );
      const exact =
        opened.length === expected.length &&
        opened.every((byte, index) => byte === expected[index]);
      opened.fill(0);
      if (!exact) return false;

      const last = frame.length - 1;
      frame[last] ^= 1;
      const altered = await decodeSealedPdfFrame(
        frame,
        context.purpose,
        fixturePdfBudget,
      );
      if (altered.frameSha256 === frameSha256) return false;

      const wrongSlot = { ...context, documentSlot: 2 };
      const wrongRevision = {
        ...context,
        reviewRevisionId: crypto.randomUUID(),
      };
      if (
        !(await refused(payload, parameters, context, passphrase + "x")) ||
        !(await refused(payload, parameters, wrongSlot, passphrase)) ||
        !(await refused(payload, parameters, wrongRevision, passphrase))
      ) {
        return false;
      }

      for (const invalid of [
        { slot: 2, version },
        { slot: context.documentSlot, version: deniedVersion },
      ]) {
        const denied = await fetch("/artifact", {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(invalid),
        });
        if (denied.status !== 404 || (await denied.arrayBuffer()).byteLength) {
          return false;
        }
      }
    }
    return true;
  } finally {
    expected.fill(0);
  }
}
