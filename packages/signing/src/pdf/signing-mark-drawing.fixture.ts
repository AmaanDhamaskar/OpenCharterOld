// SPDX-License-Identifier: AGPL-3.0-or-later

export function freezeDrawingReview(value: unknown, editable?: object) {
  if (value !== null && typeof value === "object" && value !== editable) {
    for (const child of Object.values(value)) {
      freezeDrawingReview(child, editable);
    }
    Object.freeze(value);
  }
}
