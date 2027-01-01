// SPDX-License-Identifier: AGPL-3.0-or-later
/* global document, TextEncoder */

// Runs in the original nonce-bearing guest document.
(limits) => {
  const kinds = {
    signature: { label: "Signature", maxLength: 128 },
    initials: { label: "Initials", maxLength: 16 },
    text: { label: "Text", maxLength: 1_024 },
    date: { label: "Date" },
    checkbox: { label: "Checkbox" },
  };
  const unsupportedText =
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
  const encoder = new TextEncoder();

  function integer(value, lower, upper) {
    return Number.isInteger(value) && value >= lower && value <= upper;
  }

  function checkPlan(rows, documentCount) {
    if (!Array.isArray(rows) || !integer(rows.length, 1, limits.fields)) {
      return false;
    }
    let signature = false;
    const placed = new Map();
    for (const row of rows) {
      if (!Array.isArray(row) || row.length !== 7) return false;
      const [ordinal, page, kind, x, y, width, height] = row;
      if (
        !integer(ordinal, 1, documentCount) ||
        !integer(page, 1, limits.pagesPerDocument) ||
        typeof kind !== "string" ||
        !Object.hasOwn(kinds, kind) ||
        !integer(x, 0, limits.pageUnits - 1) ||
        !integer(y, 0, limits.pageUnits - 1) ||
        !integer(width, 1, limits.pageUnits - x) ||
        !integer(height, 1, limits.pageUnits - y)
      ) {
        return false;
      }
      const key = ordinal + ":" + page;
      const rectangles = placed.get(key) ?? [];
      if (
        rectangles.some(
          ([left, top, right, bottom]) =>
            left < x + width && top < y + height && x < right && y < bottom,
        )
      ) {
        return false;
      }
      rectangles.push([x, y, x + width, y + height]);
      placed.set(key, rectangles);
      signature ||= kind === "signature";
    }
    return signature;
  }

  function validDate(value) {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!date || value.length !== 10) return false;
    const year = Number(date[1]);
    const month = Number(date[2]);
    const day = Number(date[3]);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return year > 0 && day >= 1 && day <= days[month - 1];
  }

  // Mirror T17's closed input constraints. The worker validates again before
  // accepting any future draft request.
  function fieldError(kind, value) {
    if (kind === "checkbox") {
      return typeof value === "boolean" ? "" : "Choose a checkbox value.";
    }
    if (typeof value !== "string") return "Enter a value.";
    if (kind === "date") {
      return validDate(value) ? "" : "Enter a valid calendar date.";
    }
    const { maxLength } = kinds[kind];
    if (value.length > maxLength) {
      return "Use at most " + maxLength + " characters.";
    }
    if (unsupportedText.test(value)) {
      return "Use one line without hidden or control characters.";
    }
    return value.trim().length > 0 ? "" : "Enter a value.";
  }

  function jsonBytes(value) {
    const bytes = encoder.encode(JSON.stringify(value));
    const length = bytes.length;
    bytes.fill(0);
    return length;
  }

  function mount(panel, rows, flowId, live, onEdit) {
    const heading = document.createElement("h2");
    heading.tabIndex = -1;
    heading.textContent = "Assigned signing fields";
    const instructions = document.createElement("p");
    instructions.textContent =
      "Enter your fields in the order shown. Your entries stay in this tab while access is active. A later step will show a checked preview for you to review. You will confirm your signature separately.";

    const sizeError = document.createElement("p");
    sizeError.id = "guest-field-size-error";
    sizeError.className = "field-error";
    sizeError.setAttribute("aria-live", "polite");
    const list = document.createElement("ol");
    let bytes = jsonBytes({ flowId, values: [] }) + rows.length - 1;

    const readInputs = [];
    const clearInputs = rows.map(([ordinal, page, kind], index) => {
      const { label, maxLength } = kinds[kind];
      const position = index + 1;
      const row = document.createElement("li");
      const caption = document.createElement("label");
      const location = `Document ${ordinal}, page ${page}`;
      caption.textContent = `${label} · ${location} · Field ${position}`;
      const input = document.createElement(maxLength ? "textarea" : "input");
      input.id = "guest-field-" + position;
      caption.htmlFor = input.id;
      input.autocomplete = "off";
      input.autocapitalize = "off";
      input.setAttribute("autocorrect", "off");
      input.spellcheck = false;
      if (maxLength) {
        input.rows = 1;
        // Keep one extra unit so a truncated or overlong edit is invalid.
        input.maxLength = maxLength + 1;
      } else {
        input.type = kind;
      }
      if (kind === "date") {
        input.min = "0001-01-01";
        input.max = "9999-12-31";
      }
      const checkbox = kind === "checkbox";
      input.required = !checkbox;
      if (checkbox) row.className = "field-checkbox";

      const error = document.createElement("p");
      error.id = input.id + "-error";
      error.className = "field-error";
      error.setAttribute("aria-live", "polite");
      input.setAttribute("aria-describedby", error.id + " " + sizeError.id);
      const value = () => (checkbox ? input.checked : input.value);
      let retained = value();
      let length = jsonBytes(retained);
      bytes += length;

      function showError(message) {
        if (message) input.setAttribute("aria-invalid", "true");
        else input.removeAttribute("aria-invalid");
        if (error.textContent !== message) error.textContent = message;
      }

      function validate() {
        if (!live()) return;
        const entry = value();
        const message = fieldError(kind, entry);
        if (maxLength && entry.length > maxLength + 1) {
          input.value = retained;
          showError(message);
          return;
        }
        const next = jsonBytes(entry);
        if (bytes + next - length > limits.metadataBytes) {
          if (checkbox) input.checked = retained;
          else input.value = retained;
          sizeError.textContent =
            "Together these entries are too large. Shorten the text fields.";
          return;
        }
        bytes += next - length;
        length = next;
        retained = entry;
        showError(message);
        if (sizeError.textContent) sizeError.textContent = "";
      }

      readInputs.push(value);
      input.addEventListener("focus", live);
      input.addEventListener("input", () => {
        validate();
        onEdit?.();
      });
      input.addEventListener("blur", () => {
        if (live()) showError(fieldError(kind, value()));
      });
      input.addEventListener("paste", (event) => {
        if (!live() || !maxLength) return;
        const pasted = event.clipboardData?.getData("text/plain");
        const selected = input.selectionEnd - input.selectionStart;
        const kept = input.value.length - selected;
        if (pasted !== undefined && kept + pasted.length > maxLength + 1) {
          event.preventDefault();
          showError("Use at most " + maxLength + " characters.");
        }
      });
      row.append(caption, input, error);
      list.append(row);
      return () => {
        retained = "";
        input.value = "";
        if (checkbox) input.checked = false;
        input.disabled = true;
      };
    });

    panel.append(heading, instructions, list, sizeError);
    panel.hidden = false;
    return {
      heading,
      values() {
        const values = readInputs.map((read) => read());
        if (
          values.length === rows.length &&
          values.every((value, index) => !fieldError(rows[index][2], value)) &&
          jsonBytes({ flowId, values }) <= limits.metadataBytes
        ) {
          return values;
        }
      },
      clear() {
        for (const clear of clearInputs) clear();
        clearInputs.length = 0;
        readInputs.length = 0;
      },
    };
  }

  return { checkPlan, fieldError, mount };
};
