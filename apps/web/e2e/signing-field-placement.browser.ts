// SPDX-License-Identifier: AGPL-3.0-or-later

import { mountSigningFieldPlacement } from "../../../packages/signing/src/member-shell/field-placement.ts";

const id = (ordinal: number) =>
  `00000000-0000-4000-8000-${String(ordinal).padStart(12, "0")}`;
const first = id(1);
const second = id(2);
const firstVersion = id(3);
const secondVersion = id(4);
const firstSigner = id(5);
const secondSigner = id(6);

type Options = {
  mode?: "sealed" | "viewer";
  routing?: "parallel";
  hold?: boolean;
  cross?: boolean;
  offscreen?: boolean;
  repeatLabels?: boolean;
};

type Host = Parameters<typeof mountSigningFieldPlacement>[1];
type Candidate = Parameters<Host["onReview"]>[0];

declare global {
  interface Window {
    placementOptions?: Options;
    placementFixture: {
      candidate: () => Candidate | undefined;
      distort: () => void;
      retire: () => void;
      changeSource: () => void;
      unmount: () => void;
      release: () => void;
      cleared: (count?: number) => boolean;
    };
  }
}

const options = window.placementOptions ?? {};
const authority = new AbortController();
const root = document.querySelector("main");
if (!root) throw new Error("Synthetic placement root missing.");

let latest: Candidate | undefined;
let current = true;
let delayed: (() => void) | undefined;
const delivered: Array<{
  canvas: HTMLCanvasElement;
  rendition: HTMLCanvasElement | OffscreenCanvas;
}> = [];
const viewer = options.mode === "viewer";
const grant = (
  recipientId: string,
  documentId: string,
  documentVersionId: string,
) => ({
  recipientId,
  documentId,
  documentVersionId,
  access: "preview-and-download",
});
const routing =
  viewer || options.routing
    ? { kind: "parallel" }
    : { kind: "serial", recipientIds: [secondSigner, firstSigner] };

const repeatedDocument = `Sample ${"instrument ".repeat(20)}review`;
const repeatedSigner = `Signer ${"Alder ".repeat(36)}review`;
const alternateSpacing = (label: string) => ` \t${label.replace(" ", "\n")} \t`;

const stop = mountSigningFieldPlacement(root, {
  draft: {
    mode: options.mode === "sealed" ? "sealed" : "standard",
    plan: {
      purpose: viewer ? "secure-send" : "signing",
      documents: [
        { id: first, pageCount: 2 },
        { id: second, pageCount: 1 },
      ],
      recipients: [firstSigner, secondSigner].map((id) => ({
        id,
        role: viewer ? "viewer" : "signer",
      })),
      routing,
      fields: [],
    },
    reviewedDocuments: [
      { documentId: first, documentVersionId: firstVersion, privileged: false },
      {
        documentId: second,
        documentVersionId: secondVersion,
        privileged: false,
      },
    ],
    grants: [
      grant(firstSigner, first, firstVersion),
      grant(secondSigner, first, firstVersion),
      grant(secondSigner, second, secondVersion),
      ...(options.mode === "sealed"
        ? [grant(firstSigner, second, secondVersion)]
        : []),
    ],
  },
  documents: [
    {
      id: first,
      label: options.repeatLabels ? repeatedDocument : "Sample instrument",
    },
    {
      id: second,
      label: options.repeatLabels
        ? alternateSpacing(repeatedDocument)
        : "Example schedule",
    },
  ],
  recipients: viewer
    ? []
    : [
        {
          id: firstSigner,
          label: options.repeatLabels ? repeatedSigner : "Signer Alder",
        },
        {
          id: secondSigner,
          label: options.repeatLabels
            ? alternateSpacing(repeatedSigner)
            : "Signer Birch",
        },
      ],
  authority: authority.signal,
  isCurrent: () => current,
  async openPage(target, signal) {
    if (options.hold && target.documentId === first && target.page === 2) {
      await new Promise<void>((resolve) => {
        delayed = resolve;
      });
    }
    const canvas = document.createElement("canvas");
    canvas.width = target.documentId === first ? 360 : 520;
    canvas.height = target.documentId === first ? 520 : 360;
    const offscreen = options.offscreen
      ? canvas.transferControlToOffscreen()
      : undefined;
    const art = offscreen
      ? offscreen.getContext("2d")
      : canvas.getContext("2d");
    if (!art) throw new Error("Synthetic canvas missing.");
    art.fillStyle = "#fff";
    art.fillRect(0, 0, canvas.width, canvas.height);
    art.fillStyle = "#152238";
    art.font = "16px system-ui";
    art.fillText(
      target.documentId === first ? "Sample instrument" : "Example schedule",
      20,
      38,
    );
    art.font = "12px system-ui";
    art.fillText(`Reviewed page ${target.page}`, 20, 58);
    art.fillStyle = "#d5dce6";
    for (let line = 0; line < 11; line++) {
      art.fillRect(20, 86 + line * 18, canvas.width - 40 - (line % 3) * 28, 1);
    }
    delivered.push({ canvas, rendition: offscreen ?? canvas });
    if (offscreen) {
      const clear = () => {
        offscreen.width = 0;
        offscreen.height = 0;
      };
      if (signal.aborted) clear();
      else signal.addEventListener("abort", clear, { once: true });
    }
    const version = options.cross ? secondVersion : target.documentVersionId;
    return {
      ...target,
      documentVersionId: version,
      width: canvas.width,
      height: canvas.height,
      canvas,
    };
  },
  onReview(candidate) {
    latest = candidate;
  },
});

window.placementFixture = {
  candidate: () => latest,
  distort: () => {
    if (latest) latest.plan.fields[0].rect.x = 9999;
  },
  retire: () => authority.abort(),
  changeSource: () => {
    current = false;
  },
  unmount: stop,
  release: () => delayed?.(),
  cleared: (count = delivered.length) =>
    delivered.length === count &&
    delivered.every(
      ({ canvas, rendition }) =>
        !canvas.parentNode && !rendition.width && !rendition.height,
    ),
};
