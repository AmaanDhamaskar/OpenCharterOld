// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import { pdfProcessingLimits } from "../pdf/limits.ts";
import { projectionSchema } from "../review-commitment-projections.ts";
import { closed, flowId } from "./contracts.ts";

const documentWire = /^\{"flowId":"[0-9a-f-]{36}","ordinal":[1-9][0-9]{0,9}\}$/;
const consentWire =
  /^\{"flowId":"[0-9a-f-]{36}","version":[1-9][0-9]{0,9},"accepted":true\}$/;
const document = closed({
  flowId,
  ordinal: z.int().min(1).max(pdfProcessingLimits.documents),
});
const consent = closed({
  flowId,
  version: projectionSchema.shape.terms.shape.electronicConsentVersion.unwrap(),
  accepted: z.literal(true),
});

export function readDisclosedCommandBody(
  command: "preview" | "download" | "consent",
  body: string,
) {
  // Check literal members and spelling before parsing could normalize them.
  if (command === "consent") {
    if (consentWire.exec(body)?.[0] !== body) return undefined;
    const parsed = consent.safeParse(JSON.parse(body));
    if (parsed.success) return { command, ...parsed.data };
    return undefined;
  }

  if (documentWire.exec(body)?.[0] !== body) return undefined;
  const parsed = document.safeParse(JSON.parse(body));
  if (parsed.success) return { command, ...parsed.data };
}
