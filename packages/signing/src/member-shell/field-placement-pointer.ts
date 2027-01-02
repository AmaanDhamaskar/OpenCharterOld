// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  limit,
  pageUnits,
  placeBox,
  type Rectangle,
} from "./field-placement-model.ts";

export function bindPlacementPointer(
  box: HTMLElement,
  stage: HTMLElement,
  rect: Rectangle,
  handle: HTMLElement | undefined,
  signal: AbortSignal,
  live: () => boolean,
  commit: (rect: Rectangle, changed: boolean) => void,
) {
  let gesture:
    | {
        id: number;
        x: number;
        y: number;
        left: number;
        top: number;
        resize: boolean;
      }
    | undefined;

  function pagePoint(event: PointerEvent) {
    const bounds = stage.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) * pageUnits) / bounds.width,
      y: ((event.clientY - bounds.top) * pageUnits) / bounds.height,
    };
  }

  function projection(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId || !live()) return;
    const point = pagePoint(event);
    const dx = Math.round(point.x - gesture.x);
    const dy = Math.round(point.y - gesture.y);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const moved =
      Math.abs(event.clientX - gesture.left) >= 2 ||
      Math.abs(event.clientY - gesture.top) >= 2;
    if (!moved) return rect;
    if (gesture.resize) {
      return {
        ...rect,
        width: limit(rect.width + dx, 1, pageUnits - rect.x),
        height: limit(rect.height + dy, 1, pageUnits - rect.y),
      };
    }
    return {
      ...rect,
      x: limit(rect.x + dx, 0, pageUnits - rect.width),
      y: limit(rect.y + dy, 0, pageUnits - rect.height),
    };
  }

  box.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isPrimary || event.button !== 0 || gesture || !live()) return;
      const { x, y } = pagePoint(event);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      box.setPointerCapture(event.pointerId);
      gesture = {
        id: event.pointerId,
        x,
        y,
        left: event.clientX,
        top: event.clientY,
        resize: event.target === handle,
      };
    },
    { signal },
  );
  box.addEventListener(
    "pointermove",
    (event) => {
      const next = projection(event);
      if (next) placeBox(box, next);
    },
    { signal },
  );
  box.addEventListener(
    "pointerup",
    (event) => {
      const next = projection(event);
      if (!next) return;
      gesture = undefined;
      placeBox(box, rect);
      const changed =
        next.x !== rect.x ||
        next.y !== rect.y ||
        next.width !== rect.width ||
        next.height !== rect.height;
      commit(next, changed);
    },
    { signal },
  );

  function cancel(event: PointerEvent) {
    if (gesture?.id !== event.pointerId) return;
    gesture = undefined;
    placeBox(box, rect);
  }

  box.addEventListener("pointercancel", cancel, { signal });
  box.addEventListener("lostpointercapture", cancel, { signal });
}
