// SPDX-License-Identifier: AGPL-3.0-or-later

import { parseEnvelopePlan, type EnvelopePlan } from "./envelope-plan.ts";

type FieldRectangle = EnvelopePlan["fields"][number]["rect"];

type PlacementCheckResult =
  | ReturnType<typeof parseEnvelopePlan>
  | { success: false; code: "overlapping_fields" };

function hasInteriorOverlap(
  first: FieldRectangle,
  second: FieldRectangle,
): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

/** Check draft field geometry before confirmation. */
export function checkFieldPlacements(input: unknown): PlacementCheckResult {
  const parsed = parseEnvelopePlan(input);
  if (!parsed.success) {
    return parsed;
  }

  const rectanglesByPage = new Map<string, FieldRectangle[]>();
  for (const { documentId, page, rect } of parsed.plan.fields) {
    const pageKey = `${documentId}:${page}`;
    const rectangles = rectanglesByPage.get(pageKey) ?? [];
    if (rectangles.some((existing) => hasInteriorOverlap(existing, rect))) {
      return { success: false, code: "overlapping_fields" };
    }
    rectangles.push(rect);
    rectanglesByPage.set(pageKey, rectangles);
  }
  return parsed;
}
