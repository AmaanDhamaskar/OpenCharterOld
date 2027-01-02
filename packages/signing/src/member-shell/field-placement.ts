// SPDX-License-Identifier: AGPL-3.0-or-later

import { openSigningFieldEditor } from "../draft/field-editor.ts";
import { fieldControls } from "./field-placement-controls.ts";
import {
  errorMessage,
  fieldKinds,
  kindLabel,
  labelsFor,
  placeBox,
  type Candidate,
  type Editor,
  type Label,
  type PageTarget,
  type ReviewedPage,
  type Snapshot,
} from "./field-placement-model.ts";
import { bindPlacementPointer } from "./field-placement-pointer.ts";
import {
  action,
  element,
  labeled,
  picker,
  placementView,
} from "./field-placement-view.ts";

const unavailable = "Field placement is unavailable.";
const pageUnavailable = "The reviewed page is unavailable.";
const zoomLevels = [100, 125, 150, 200];
const activeMounts = new WeakMap<HTMLElement, () => void>();

type Host = Readonly<{
  draft: unknown;
  documents: readonly Label[];
  recipients: readonly Label[];
  authority: AbortSignal;
  isCurrent: () => boolean;
  openPage: (
    target: Readonly<PageTarget>,
    signal: AbortSignal,
  ) => Promise<ReviewedPage | null>;
  onReview: (candidate: Candidate) => void;
}>;

function authorized(authority: AbortSignal, isCurrent: () => boolean) {
  try {
    return !authority.aborted && isCurrent() === true && !authority.aborted;
  } catch {
    return false;
  }
}

function discard(canvas: HTMLCanvasElement) {
  canvas.remove();
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // A transferred canvas's backing store belongs to the host.
  }
}

function showUnavailable(root: HTMLElement) {
  const message = element(root.ownerDocument, "p", unavailable);
  message.setAttribute("role", "status");
  root.replaceChildren(message);
  return () => {};
}

function signersInOrder({ recipients, routing }: Snapshot["draft"]["plan"]) {
  return routing.kind === "serial"
    ? routing.recipientIds
    : recipients.filter(({ role }) => role === "signer").map(({ id }) => id);
}

/** Mount one authorized standard draft. The host must retire it on invalidation. */
export function mountSigningFieldPlacement(root: HTMLElement, host: Host) {
  activeMounts.get(root)?.();
  const win = root.ownerDocument.defaultView;
  const canOpen = authorized(host.authority, host.isCurrent);
  if (!win || !root.isConnected || !canOpen) {
    return showUnavailable(root);
  }
  const opened = openSigningFieldEditor(host.draft);
  if (!opened.success) return showUnavailable(root);

  const { draft } = opened.editor.read();
  if (draft.mode !== "standard") return showUnavailable(root);
  const documentLabels = labelsFor(
    draft.plan.documents.map(({ id }) => id),
    host.documents,
  );
  const recipientLabels = labelsFor(
    signersInOrder(draft.plan),
    host.recipients,
  );
  if (!documentLabels || !recipientLabels) return showUnavailable(root);

  return runPlacement(
    root,
    win,
    opened.editor,
    documentLabels,
    recipientLabels,
    host.authority,
    host.isCurrent,
    host.openPage,
    host.onReview,
  );
}

function runPlacement(
  root: HTMLElement,
  win: Window & typeof globalThis,
  initial: Editor,
  documentLabels: Map<string, string>,
  recipientLabels: Map<string, string>,
  authority: AbortSignal,
  isCurrent: Host["isCurrent"],
  openPage: Host["openPage"],
  onReview: Host["onReview"],
) {
  let editor: Editor | undefined = initial;
  const doc = root.ownerDocument;
  const view = placementView(root);
  const lifecycle = new AbortController();
  const lastPage = new Map<string, number>();
  let controls: AbortController | undefined;
  let request: AbortController | undefined;
  let target: Readonly<PageTarget> | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let activeSigner = 0;
  let zoom = 0;

  function clearPage() {
    controls?.abort();
    request?.abort();
    request = undefined;
    target = undefined;
    if (canvas) discard(canvas);
    canvas = undefined;
    view.overlay.replaceChildren();
    view.pageSurface.hidden = true;
    view.pageSurface.style.removeProperty("aspect-ratio");
    view.pageScroll.scrollLeft = 0;
    view.pageScroll.scrollTop = 0;
  }

  function retire() {
    if (!editor) return;
    const focusInside = root.contains(doc.activeElement);
    editor = undefined;
    activeMounts.delete(root);
    lifecycle.abort();
    clearPage();
    documentLabels.clear();
    recipientLabels.clear();
    lastPage.clear();
    focus.clear();
    view.caption.textContent = "";
    view.placeholder.textContent = "";
    view.toolbar.replaceChildren();
    view.inspector.replaceChildren();
    view.review.replaceChildren();
    view.status.textContent = unavailable;
    root.replaceChildren(view.status);
    if (focusInside) view.status.focus();
  }

  function live() {
    if (!root.isConnected || !authorized(authority, isCurrent)) retire();
    return editor;
  }

  async function loadPage(need: Readonly<PageTarget>) {
    clearPage();
    if (!live()) return;
    const pending = new AbortController();
    request = pending;
    target = need;
    view.placeholder.hidden = false;
    view.placeholder.textContent = "Loading the reviewed page…";
    view.status.textContent = "";

    let page: ReviewedPage | null = null;
    try {
      page = await openPage(need, pending.signal);
    } catch {
      // The host failure does not contribute page content or diagnostics.
    }
    const returned = page?.canvas;
    const available = live() && request === pending && !pending.signal.aborted;
    const freshCanvas =
      returned instanceof win.HTMLCanvasElement &&
      returned.ownerDocument === doc &&
      !returned.parentNode;
    if (!available) {
      if (freshCanvas) discard(returned);
      return;
    }

    if (
      !page ||
      !freshCanvas ||
      returned.width < 1 ||
      returned.height < 1 ||
      page.documentId !== need.documentId ||
      page.documentVersionId !== need.documentVersionId ||
      page.page !== need.page ||
      !Number.isFinite(page.width) ||
      !Number.isFinite(page.height) ||
      page.width <= 0 ||
      page.height <= 0 ||
      !Number.isFinite(page.width / page.height) ||
      page.width / page.height <= 0
    ) {
      if (freshCanvas) discard(returned);
      view.placeholder.textContent = pageUnavailable;
      view.status.textContent = pageUnavailable;
      pending.abort();
      return;
    }
    canvas = returned;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Reviewed page");
    view.artwork.replaceChildren(canvas);
    view.pageSurface.style.aspectRatio = `${page.width} / ${page.height}`;
    view.placeholder.hidden = true;
    view.placeholder.textContent = "";
    view.pageSurface.hidden = false;
    view.status.textContent = "Reviewed page ready.";
    refresh();
  }

  function refresh(focusKey?: string) {
    const snapshot = live()?.read();
    if (!snapshot) return;
    const { draft, page, revision, selectedFieldId } = snapshot;
    const { documents, routing } = draft.plan;
    const current = documents.findIndex(({ id }) => id === page.documentId);
    const { pageCount } = documents[current];
    if (target?.documentId !== page.documentId || target?.page !== page.page) {
      const source = draft.reviewedDocuments.find(
        ({ documentId }) => documentId === page.documentId,
      );
      if (source) {
        const documentVersionId = source.documentVersionId;
        void loadPage(Object.freeze({ ...page, documentVersionId }));
      }
    }
    if (!editor) return;
    lastPage.set(page.documentId, page.page);
    const fields = draft.plan.fields.filter(
      ({ documentId, page: number }) =>
        documentId === page.documentId && number === page.page,
    );
    const ids = signersInOrder(draft.plan);
    const signersOnPage = new Set(
      draft.grants
        .filter(({ documentId }) => documentId === page.documentId)
        .map(({ recipientId }) => recipientId),
    );
    const signerChoices = ids.map((id) =>
      signersOnPage.has(id)
        ? (recipientLabels.get(id) ?? "")
        : `${recipientLabels.get(id)} (no grant)`,
    );

    controls?.abort();
    controls = new AbortController();
    const { signal } = controls;
    const previousFocus = Array.from(focus.entries()).find(
      ([, node]) => node === doc.activeElement,
    )?.[0];
    focus.clear();
    const stillCurrent = () => (signal.aborted ? undefined : live());

    function apply(command: unknown, nextFocus?: string) {
      const active = stillCurrent();
      if (!active || command === undefined) return;
      const result = active.apply(revision, command);
      if (!result.success) {
        view.status.textContent = errorMessage(result.code);
        return;
      }
      view.status.textContent = "Draft updated.";
      refresh(nextFocus);
    }

    function turn(documentId: string, page: number, nextFocus?: string) {
      apply({ kind: "select-page", documentId, page }, nextFocus);
    }

    const documentPicker = picker(
      doc,
      documents.map(({ id }) => documentLabels.get(id) ?? ""),
      current,
    );
    documentPicker.addEventListener(
      "change",
      () => {
        const choice = documents[documentPicker.selectedIndex];
        if (choice) turn(choice.id, lastPage.get(choice.id) ?? 1);
      },
      { signal },
    );

    const previous = action(
      doc,
      "Previous page",
      () => turn(page.documentId, page.page - 1),
      signal,
    );
    const next = action(
      doc,
      "Next page",
      () => turn(page.documentId, page.page + 1),
      signal,
    );
    previous.disabled = page.page === 1;
    next.disabled = page.page === pageCount;
    const number = element(doc, "span", `Page ${page.page} of ${pageCount}`);
    number.className = "oc-placement-page-number";
    const step = element(doc, "div");
    step.className = "oc-placement-step";
    step.append(previous, number, next);

    const scale = picker(
      doc,
      zoomLevels.map((value) => `${value}%`),
      zoom,
    );
    scale.addEventListener(
      "change",
      () => {
        if (!stillCurrent()) return;
        zoom = scale.selectedIndex;
        view.pageSurface.style.width = `${zoomLevels[zoom]}%`;
      },
      { signal },
    );
    view.caption.textContent = documentLabels.get(page.documentId) ?? "";
    view.toolbar.replaceChildren(
      labeled(doc, "Document", documentPicker),
      step,
      labeled(doc, "Page zoom", scale),
    );
    focus.set("document", documentPicker);
    focus.set("previous", previous);
    focus.set("next", next);
    focus.set("zoom", scale);

    const ready = Boolean(canvas);
    const review = action(
      doc,
      "Continue to review",
      () => {
        if (!canvas) return;
        const result = stillCurrent()?.prepareReview(revision);
        if (!result) return;
        if (!result.success) {
          // T02 reports coincident placements as duplicates. IDs are unique here.
          view.status.textContent = errorMessage(
            result.code === "duplicate" ? "overlapping_fields" : result.code,
          );
          return;
        }
        if (!stillCurrent()) return;
        view.status.textContent = "Draft prepared for review.";
        try {
          onReview(result.candidate);
        } catch {
          if (live()) view.status.textContent = "Review is unavailable.";
        }
      },
      signal,
    );
    review.disabled = !ready;
    view.review.replaceChildren(review);
    focus.set("review", review);

    function add(kindIndex: number, signer: number) {
      if (!canvas || !stillCurrent()) return;
      const [kind, , width, height] = fieldKinds[kindIndex];
      apply({
        kind: "add",
        field: {
          id: win.crypto.randomUUID(),
          kind,
          recipientId: ids[signer],
          rect: { x: 500, y: 500 + (fields.length % 10) * 800, width, height },
        },
      });
    }

    view.inspector.replaceChildren(
      fieldControls(
        { doc, signal, focus, apply },
        {
          fields,
          selectedId: selectedFieldId,
          signers: { ids, labels: signerChoices, active: activeSigner },
          recipientLabels,
          route: routing.kind,
          editable: ready,
          add,
          choose(index) {
            if (stillCurrent()) activeSigner = index;
          },
        },
      ),
    );
    view.overlay.replaceChildren();
    if (ready) {
      for (const field of fields) {
        const selected = field.id === selectedFieldId;
        const box = element(doc, "div", kindLabel(field.kind));
        box.className = "oc-placement-box";
        box.classList.toggle("oc-placement-box-selected", selected);
        placeBox(box, field.rect);
        const handle = selected ? element(doc, "span") : undefined;
        if (handle) {
          handle.className = "oc-placement-handle";
          box.append(handle);
        }
        bindPlacementPointer(
          box,
          view.pageSurface,
          field.rect,
          handle,
          signal,
          () => Boolean(stillCurrent()),
          (rect, changed) => {
            const active = stillCurrent();
            if (!active) return;
            if (!selected) {
              const result = active.apply(revision, {
                kind: "select-field",
                fieldId: field.id,
              });
              if (!result.success) return;
            }
            if (changed) {
              const result = active.apply(active.read().revision, {
                kind: "resize",
                rect,
              });
              if (!result.success) {
                view.status.textContent = errorMessage(result.code);
              } else {
                view.status.textContent = "Draft updated.";
              }
            }
            refresh(field.id);
          },
        );
        view.overlay.append(box);
      }
    }

    if (focusKey || previousFocus) {
      const node = focus.get(focusKey ?? previousFocus ?? "");
      if (node?.matches(":disabled")) documentPicker.focus();
      else (node ?? documentPicker).focus({ preventScroll: true });
    }
  }

  const focus = new Map<string, HTMLElement>();
  const { signal } = lifecycle;
  authority.addEventListener("abort", retire, { signal });
  win.addEventListener("pagehide", retire, { signal });
  win.addEventListener("popstate", retire, { signal });
  win.addEventListener("hashchange", retire, { signal });
  activeMounts.set(root, retire);
  refresh();
  return retire;
}
