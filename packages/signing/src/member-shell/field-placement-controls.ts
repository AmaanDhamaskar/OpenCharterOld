// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  fieldKinds,
  kindLabel,
  limit,
  pageUnits,
  type Field,
  type Snapshot,
} from "./field-placement-model.ts";
import { action, element, labeled, picker } from "./field-placement-view.ts";

type Controls = {
  doc: Document;
  signal: AbortSignal;
  focus: Map<string, HTMLElement>;
  apply: (command: unknown, focus?: string) => void;
};

type Signers = {
  ids: readonly string[];
  labels: readonly string[];
  active: number;
};

const spotLabels = ["Left", "Top", "Width", "Height"] as const;
const axes = ["x", "y", "width", "height"] as const;
const directions = [
  ["Move left", -100, 0],
  ["Move up", 0, -100],
  ["Move down", 0, 100],
  ["Move right", 100, 0],
] as const;

function integer(input: HTMLInputElement) {
  return /^\d{1,5}$/.test(input.value) ? Number(input.value) : NaN;
}

function editControls(
  controls: Controls,
  signers: Signers,
  selected: Field,
  assignedLabel: string,
) {
  const { doc, signal, focus, apply } = controls;
  const group = element(doc, "section");
  group.append(
    element(doc, "h3", "Selected field"),
    element(doc, "p", `${kindLabel(selected.kind)} · ${assignedLabel}`),
  );

  const form = element(doc, "form");
  form.noValidate = true;
  form.autocomplete = "off";
  const position = element(doc, "div");
  position.className = "oc-placement-coordinates";
  const coordinates = axes.map((axis, index) => {
    const input = element(doc, "input");
    input.value = String(selected.rect[axis]);
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.maxLength = 5;
    focus.set(axis, input);
    position.append(labeled(doc, spotLabels[index], input));
    return input;
  });
  const save = element(doc, "button", "Apply position");
  save.type = "submit";
  focus.set("position", save);
  form.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      const [x, y, width, height] = coordinates.map(integer);
      const rect = { x, y, width, height };
      const unchanged = axes.every(
        (axis) => rect[axis] === selected.rect[axis],
      );
      apply(unchanged ? undefined : { kind: "resize", rect });
    },
    { signal },
  );
  const units = element(doc, "p", "Whole page units from 0 to 10,000.");
  units.className = "oc-placement-hint";
  form.append(units, position, save);

  const moves = element(doc, "div");
  moves.className = "oc-placement-moves";
  for (const [label, dx, dy] of directions) {
    const { x, y, width, height } = selected.rect;
    const nextX = limit(x + dx, 0, pageUnits - width);
    const nextY = limit(y + dy, 0, pageUnits - height);
    const move = action(
      doc,
      label,
      () =>
        apply(
          nextX === x && nextY === y
            ? undefined
            : { kind: "move", x: nextX, y: nextY },
        ),
      signal,
    );
    focus.set(label, move);
    moves.append(move);
  }

  const signer = picker(
    doc,
    signers.labels,
    signers.ids.indexOf(selected.recipientId),
  );
  const reassign = action(
    doc,
    "Reassign field",
    () => {
      const recipientId = signers.ids[signer.selectedIndex];
      apply(
        recipientId === selected.recipientId
          ? undefined
          : { kind: "reassign", recipientId },
      );
    },
    signal,
  );
  const remove = action(
    doc,
    "Remove field",
    () => apply({ kind: "remove" }, "add"),
    signal,
  );
  const assignment = element(doc, "div");
  assignment.className = "oc-placement-assignment";
  assignment.append(labeled(doc, "Assign to", signer), reassign, remove);
  focus.set("reassign", reassign);
  group.append(form, moves, assignment);
  return group;
}

export function fieldControls(
  controls: Controls,
  options: {
    fields: readonly Field[];
    selectedId: string | null;
    signers: Signers;
    recipientLabels: ReadonlyMap<string, string>;
    route: Snapshot["draft"]["plan"]["routing"]["kind"];
    editable: boolean;
    add: (kind: number, signer: number) => void;
    choose: (signer: number) => void;
  },
) {
  const { doc, signal, focus, apply } = controls;
  const { fields, selectedId, signers, recipientLabels } = options;
  const content = doc.createDocumentFragment();

  const addFields = element(doc, "section");
  const route =
    options.route === "serial" ? "Signers in order" : "Signers in parallel";
  const addTitle = element(doc, "h2", "Add a field");
  const signer = picker(doc, signers.labels, signers.active);
  const kind = picker(
    doc,
    fieldKinds.map((entry) => entry[1]),
    0,
  );
  const add = action(
    doc,
    "Add field",
    () => options.add(kind.selectedIndex, signer.selectedIndex),
    signal,
  );
  const undo = action(doc, "Undo", () => apply({ kind: "undo" }), signal);
  signer.addEventListener(
    "change",
    () => options.choose(signer.selectedIndex),
    { signal },
  );
  for (const control of [add, kind, signer, undo]) {
    control.disabled = !options.editable;
  }

  const actions = element(doc, "div");
  actions.className = "oc-placement-actions";
  actions.append(add, undo);
  addFields.append(
    addTitle,
    labeled(doc, route, signer),
    labeled(doc, "Field type", kind),
    actions,
  );
  focus.set("signer", signer);
  focus.set("kind", kind);
  focus.set("add", add);
  focus.set("undo", undo);
  content.append(addFields);

  if (!options.editable) return content;

  const list = element(doc, "section");
  list.append(element(doc, "h2", "Fields on this page"));
  if (!fields.length) list.append(element(doc, "p", "No fields on this page."));
  for (const [index, field] of fields.entries()) {
    const label = recipientLabels.get(field.recipientId) ?? "";
    const name = `${kindLabel(field.kind)} · ${label}`;
    const select = action(
      doc,
      name,
      () => apply({ kind: "select-field", fieldId: field.id }),
      signal,
    );
    if (
      fields.some(
        (other) =>
          other !== field &&
          other.kind === field.kind &&
          other.recipientId === field.recipientId,
      )
    ) {
      select.setAttribute("aria-label", `${name}, field ${index + 1}`);
    }
    select.setAttribute("aria-pressed", String(field.id === selectedId));
    focus.set(field.id, select);
    list.append(select);
  }
  content.append(list);

  const selected = fields.find(({ id }) => id === selectedId);
  if (selected) {
    content.append(
      editControls(
        controls,
        signers,
        selected,
        recipientLabels.get(selected.recipientId) ?? "",
      ),
    );
  }
  return content;
}
