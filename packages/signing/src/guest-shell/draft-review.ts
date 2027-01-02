// SPDX-License-Identifier: AGPL-3.0-or-later

import { openBrokerDraftPresentation } from "../draft/broker-presentation.ts";

type Presentation = NonNullable<
  Awaited<ReturnType<typeof openBrokerDraftPresentation>>
>;
type Options = Parameters<typeof openBrokerDraftPresentation>[0];
type Action = NonNullable<ReturnType<Presentation["capture"]>>;
type Entry = Options["values"][number];
type FieldRow = readonly [
  ordinal: number,
  page: number,
  kind: Entry["kind"],
  x: number,
  y: number,
  width: number,
  height: number,
];

type Prepared = {
  authority: object;
  draftVersion: object;
  job: Options["job"];
  fields: readonly Readonly<{ fieldId: string; position: FieldRow }>[];
  deliver: (
    request: Parameters<Options["submit"]>[0],
    response: Response,
  ) => Promise<string>;
  accepted: Options["accepted"];
  current: () => boolean;
  painted: (slot: number, page: number) => boolean;
  confirm: (action: Action, dispatch: () => void) => void;
};

type Prepare = (input: {
  exchange: object;
  flowId: string;
  pane: HTMLCanvasElement;
  signal: AbortSignal;
}) => Prepared | undefined;

type Review = {
  panel: HTMLElement;
  flowId: string;
  rows: readonly FieldRow[];
  values: readonly Entry["value"][];
  signal: AbortSignal;
  current: () => boolean;
  documentDeadline: () => number;
  submit: (
    signal: AbortSignal,
  ) => Promise<{ response: Response; pages: readonly number[] }>;
  offer: (button: HTMLButtonElement, activate: () => void) => void;
  dismiss: (button: HTMLButtonElement) => void;
  confirm: (
    bind: (dispatch: () => void) => void,
    isCurrent: () => boolean,
  ) => void;
  retired: () => void;
};

const labels = {
  signature: "Signature",
  initials: "Initials",
  date: "Date",
  text: "Text",
  checkbox: "Checkbox",
};

function visible(element: HTMLElement) {
  return (
    element.isConnected &&
    element.checkVisibility({
      checkOpacity: true,
      checkVisibilityCSS: true,
    }) &&
    !element.closest("[hidden], [inert], [aria-hidden=true]")
  );
}

/** Package this trusted parent code with the qualified T270 transport and job adapter. */
export function createGuestDraftReview(prepare: Prepare) {
  return async function openReview(review: Review) {
    const { panel, flowId, signal, rows } = review;
    const lifecycle = new AbortController();
    const exchange = Object.freeze({});
    const heading = document.createElement("h2");
    const position = document.createElement("p");
    const canvas = document.createElement("canvas");
    const accessible = document.createElement("dl");
    const navigation = document.createElement("nav");
    const previous = document.createElement("button");
    const next = document.createElement("button");
    const confirm = document.createElement("button");
    const buttons = [previous, next, confirm];
    let display: Presentation | undefined;
    let locations: Readonly<{ slot: number; page: number }>[] = [];
    let at = 0;
    let entries: Entry[] = [];
    let marks: {
      entry: Entry;
      label: HTMLElement;
      title: string;
      value: HTMLElement;
      text: string;
    }[] = [];
    let settled = false;
    let confirming = false;
    // Page visibility is also checked synchronously on receipt and at action.
    const observer = new MutationObserver(retire);

    function retire() {
      if (lifecycle.signal.aborted) return;
      lifecycle.abort();
      signal.removeEventListener("abort", retire);
      observer.disconnect();
      for (const button of buttons) {
        button.disabled = true;
        review.dismiss(button);
      }
      display?.retire();
      display = undefined;
      entries = [];
      locations = [];
      marks = [];
      canvas.width = 0;
      canvas.height = 0;
      panel.hidden = true;
      panel.replaceChildren();
      if (!signal.aborted) review.retired();
    }

    try {
      if (signal.aborted || !review.current()) return;
      signal.addEventListener("abort", retire, { once: true });
      const adapter = prepare({
        exchange,
        flowId,
        pane: canvas,
        signal: lifecycle.signal,
      });
      if (
        !adapter ||
        adapter.job.pane !== canvas ||
        adapter.fields.length !== rows.length
      ) {
        retire();
        return;
      }

      entries = rows.map((row, index) => {
        const field = adapter.fields[index];
        if (
          !field ||
          field.position.length !== row.length ||
          !row.every((part, position) => part === field.position[position])
        ) {
          throw new Error("Assigned fields changed.");
        }
        // The editor supplies the exact T17 kind and input value in assigned order.
        return {
          fieldId: field.fieldId,
          kind: row[2],
          value: review.values[index],
        } as Entry;
      });

      function current() {
        return (
          !lifecycle.signal.aborted &&
          review.current() &&
          adapter?.current() === true
        );
      }

      function updateButtons() {
        previous.disabled = confirming || !settled || at === 0;
        next.disabled = confirming || !settled || at === locations.length - 1;
        confirm.disabled =
          confirming || !settled || display?.isReady() !== true;
      }

      function select(index: number) {
        if (confirming || !display || !locations[index] || !current()) return;
        const focus = document.activeElement;
        at = index;
        settled = false;
        updateButtons();
        const { slot, page } = locations[at];
        const label = `Document ${slot + 1}, page ${page + 1}`;
        position.textContent = `${label} · Page ${at + 1} of ${locations.length}`;
        canvas.setAttribute("aria-label", label);
        // Clear the previous bitmap before exposing the next page's values.
        const width = canvas.width;
        canvas.width = width;
        showValues(slot, page);
        if (!display.present(slot, page)) {
          retire();
          return;
        }
        if (focus === previous || focus === next) position.focus();
      }

      function showValues(slot: number, page: number) {
        marks = [];
        accessible.replaceChildren();
        for (const [index, entry] of entries.entries()) {
          const [ordinal, fieldPage] = rows[index];
          if (ordinal !== slot + 1 || fieldPage !== page + 1) continue;
          const label = document.createElement("dt");
          const value = document.createElement("dd");
          const title = `${labels[entry.kind]} · Field ${index + 1}`;
          label.textContent = title;
          const text =
            typeof entry.value === "boolean"
              ? entry.value
                ? "Checked"
                : "Unchecked"
              : entry.value;
          value.textContent = text;
          accessible.append(label, value);
          marks.push({ entry, label, title, value, text });
        }
      }

      function confirmDraft() {
        if (confirming || !settled || !current() || !adapter) return;
        const action = display?.capture();
        if (!action || !action.readCurrent()) {
          retire();
          return;
        }
        confirming = true;
        updateButtons();
        review.confirm(
          (dispatch) => adapter.confirm(action, dispatch),
          () => action.readCurrent() !== undefined,
        );
      }

      type Job = NonNullable<Awaited<ReturnType<Options["accepted"]>>>["job"];
      let acceptedJob: Job | undefined;
      installControls();
      display = await openBrokerDraftPresentation({
        origin: window.location.origin,
        flowId,
        exchange,
        authority: adapter.authority,
        draftVersion: adapter.draftVersion,
        values: entries,
        job: adapter.job,
        documentDeadline: review.documentDeadline,
        visibility: document,
        lifecycle: lifecycle.signal,
        current,
        observe() {
          const page = locations[at];
          if (
            !acceptedJob ||
            !page ||
            !visible(panel) ||
            !visible(canvas) ||
            (settled && !adapter.painted(page.slot, page.page)) ||
            accessible.children.length !== 2 * marks.length ||
            !marks.every(
              ({ label, title, value, text }, index) =>
                accessible.children[2 * index] === label &&
                accessible.children[2 * index + 1] === value &&
                label.textContent === title &&
                value.textContent === text &&
                visible(label) &&
                visible(value),
            )
          ) {
            return undefined;
          }
          return {
            ...page,
            job: acceptedJob,
            authority: adapter.authority,
            draftVersion: adapter.draftVersion,
            releaseIds: acceptedJob.slots.map(({ releaseIds }) => releaseIds),
            pane: canvas,
            visible: true,
            values: marks.map(({ entry }) => entry),
          };
        },
        async submit(request) {
          const { response, pages } = await review.submit(request.signal);
          locations = pages.flatMap((count, slot) =>
            Array.from({ length: count }, (_, page) => ({ slot, page })),
          );
          if (!current()) throw new Error("Draft review expired.");
          const projection = await adapter.deliver(request, response);
          return { exchange, response, projection };
        },
        async accepted(deliverySignal) {
          const result = await adapter.accepted(deliverySignal);
          if (!result || !current()) return undefined;
          const counts = result.job.slots.map(
            ({ pageDigests }) => pageDigests.length,
          );
          const total = counts.reduce((sum, count) => sum + count, 0);
          if (
            total !== locations.length ||
            locations.some(({ slot, page }) => !(page < counts[slot]))
          ) {
            return undefined;
          }
          acceptedJob = result.job;
          showValues(0, 0);
          panel.hidden = false;
          const attributes = {
            attributes: true,
            attributeFilter: [
              "hidden",
              "inert",
              "aria-hidden",
              "style",
              "class",
            ],
          };
          for (
            let element: HTMLElement | null = panel;
            element;
            element = element.parentElement
          ) {
            observer.observe(element, attributes);
          }
          observer.observe(canvas, attributes);
          return result;
        },
        clearPane: retire,
        onPresented(slot, page) {
          if (!adapter.painted(slot, page)) return false;
          settled = true;
          updateButtons();
          return true;
        },
      });

      if (!display || !current()) {
        retire();
        return;
      }
      heading.focus();
      select(0);

      // The adapter and the checked display are owned by the same pane and exchange.
      function installControls() {
        heading.textContent = "Review your checked draft";
        heading.tabIndex = -1;
        position.tabIndex = -1;
        position.setAttribute("role", "status");
        position.setAttribute("aria-atomic", "true");
        canvas.setAttribute("role", "img");
        navigation.setAttribute("aria-label", "Checked draft pages");
        buttons.forEach((button) => (button.type = "button"));
        previous.textContent = "Previous checked page";
        next.textContent = "Next checked page";
        confirm.textContent = "Confirm signature";
        review.offer(previous, () => select(at - 1));
        review.offer(next, () => select(at + 1));
        review.offer(confirm, confirmDraft);
        navigation.append(previous, next);
        panel.append(
          heading,
          position,
          canvas,
          accessible,
          navigation,
          confirm,
        );
        updateButtons();
      }
      return !lifecycle.signal.aborted;
    } catch {
      retire();
    }
  };
}
