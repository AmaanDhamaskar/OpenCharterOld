// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { openSigningFieldEditor } from "../draft/field-editor.ts";
import { envelopePlanLimits } from "../envelope-plan.ts";

export type Editor = Extract<
  ReturnType<typeof openSigningFieldEditor>,
  { success: true }
>["editor"];
export type Snapshot = ReturnType<Editor["read"]>;
export type Candidate = Extract<
  ReturnType<Editor["prepareReview"]>,
  { success: true }
>["candidate"];
export type Field = Snapshot["draft"]["plan"]["fields"][number];
export type Rectangle = Field["rect"];
export type PageTarget = Snapshot["page"] & { documentVersionId: string };
export type Label = Readonly<{ id: string; label: string }>;
export type ReviewedPage = Readonly<
  PageTarget & { width: number; height: number; canvas: HTMLCanvasElement }
>;

export const pageUnits = envelopePlanLimits.pageUnits;

export const fieldKinds = [
  ["signature", "Signature", 2600, 650],
  ["initials", "Initials", 1100, 550],
  ["date", "Date", 1500, 550],
  ["text", "Text", 2500, 600],
  ["checkbox", "Checkbox", 480, 380],
] as const;

export function kindLabel(kind: Field["kind"]) {
  return fieldKinds.find(([value]) => value === kind)?.[1] ?? "Field";
}

// Match the GUID rule in the T121 field editor input.
const labelKeySchema = z.guid().length(36).toLowerCase();

export function labelsFor(ids: readonly string[], entries: readonly Label[]) {
  if (ids.length !== entries.length) return;
  const labels = new Map<string, string>();
  const ordinals = new Map(ids.map((id, index) => [id, index + 1]));
  for (const { id: key, label } of entries) {
    const parsed = labelKeySchema.safeParse(key);
    if (!parsed.success) return;
    const id = parsed.data;
    const ordinal = ordinals.get(id);
    if (
      ordinal === undefined ||
      labels.has(id) ||
      typeof label !== "string" ||
      !label.trim() ||
      label.length > 240
    ) {
      return;
    }
    labels.set(id, `${ordinal}. ${label.trim()}`);
  }
  return labels;
}

export function placeBox(node: HTMLElement, rect: Rectangle) {
  node.style.left = `${rect.x / 100}%`;
  node.style.top = `${rect.y / 100}%`;
  node.style.width = `${rect.width / 100}%`;
  node.style.height = `${rect.height / 100}%`;
}

export function limit(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, value));
}

export function errorMessage(code: string) {
  switch (code) {
    case "missing_signature":
      return "Add a signature field for each signer before review.";
    case "overlapping_fields":
      return "Fields overlap. Move or resize the overlapping fields before review.";
    case "missing_grant":
      return "This signer has no grant for the reviewed document.";
    case "invalid_rectangle":
    case "invalid_shape":
      return "Enter a rectangle within the page using whole page units.";
    case "nothing_to_undo":
      return "There is no field edit to undo.";
    case "field_limit":
      return "This draft has reached its field limit.";
    case "stale_edit":
      return "The current field controls have changed.";
    default:
      return "This field change is unavailable.";
  }
}
