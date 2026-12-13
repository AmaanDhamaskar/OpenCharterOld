// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";

export const rankingLimits = Object.freeze({
  queryCodeUnits: 512,
  passageCodeUnits: 2_048,
  passagesPerBatch: 128,
  embeddingDimensions: 256,
});

export type RankingPassage = Readonly<{
  documentId: string;
  versionId: string;
  privileged: boolean;
  page: number;
  start: number;
  text: string;
}>;

export type TextRange = Readonly<{ start: number; end: number }>;
export type PassageSource = Omit<RankingPassage, "privileged" | "text"> &
  TextRange;
type ValidPassage = { source: PassageSource; text: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const loneSurrogate = /[\uD800-\uDFFF]/u;
const segmenter = new Intl.Segmenter("en", { granularity: "word" });

export function isWellFormedText(text: string): boolean {
  return !loneSurrogate.test(text);
}

export function* rankingWords(text: string) {
  for (const { segment, index, isWordLike } of segmenter.segment(text)) {
    if (isWordLike) {
      yield {
        key: segment.toLowerCase().normalize("NFC"),
        index,
        length: segment.length,
      };
    }
  }
}

function ownValue(object: object, key: PropertyKey): unknown {
  return Object.getOwnPropertyDescriptor(object, key)?.value;
}

export function readPassageBatch(
  batch: readonly RankingPassage[],
): ValidPassage[] | "invalid-passage" | "passage-limit" | "batch-limit" {
  if (types.isProxy(batch) || !Array.isArray(batch)) return "invalid-passage";
  const accepted: ValidPassage[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < batch.length; i++) {
    const item = ownValue(batch, i);
    if (typeof item !== "object" || item === null || types.isProxy(item))
      return "invalid-passage";

    // Check privilege without accessing the item's content or identity.
    const privileged = ownValue(item, "privileged");
    if (privileged === true) continue;
    if (privileged !== false) return "invalid-passage";
    if (accepted.length === rankingLimits.passagesPerBatch)
      return "batch-limit";
    const prototype = Object.getPrototypeOf(item);
    if (
      (prototype !== Object.prototype && prototype !== null) ||
      Reflect.ownKeys(item).length !== 6
    ) {
      return "invalid-passage";
    }
    const documentId = ownValue(item, "documentId");
    const versionId = ownValue(item, "versionId");
    const page = ownValue(item, "page");
    const start = ownValue(item, "start");
    const text = ownValue(item, "text");
    if (
      typeof documentId !== "string" ||
      documentId.length !== 36 ||
      !uuid.test(documentId) ||
      typeof versionId !== "string" ||
      versionId.length !== 36 ||
      !uuid.test(versionId) ||
      typeof page !== "number" ||
      !Number.isSafeInteger(page) ||
      page < 1 ||
      typeof start !== "number" ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      typeof text !== "string" ||
      text.length === 0
    ) {
      return "invalid-passage";
    }
    if (text.length > rankingLimits.passageCodeUnits) return "passage-limit";
    const end = start + text.length;
    if (!Number.isSafeInteger(end) || !isWellFormedText(text))
      return "invalid-passage";
    const source = { documentId, versionId, page, start, end };
    const key = `${documentId}:${versionId}:${page}:${start}:${end}`;
    if (seen.has(key)) return "invalid-passage";
    seen.add(key);
    accepted.push({ source, text });
  }
  return accepted;
}
