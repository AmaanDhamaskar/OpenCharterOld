// SPDX-License-Identifier: AGPL-3.0-or-later

export function element<Tag extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: Tag,
  text?: string,
) {
  const node = doc.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function action(
  doc: Document,
  label: string,
  run: () => void,
  signal: AbortSignal,
) {
  const button = element(doc, "button", label);
  button.type = "button";
  button.addEventListener("click", run, { signal });
  return button;
}

export function labeled(doc: Document, text: string, control: HTMLElement) {
  const label = element(doc, "label", text);
  control.setAttribute("aria-label", text);
  label.append(control);
  return label;
}

export function picker(
  doc: Document,
  choices: readonly string[],
  index: number,
) {
  const select = element(doc, "select");
  select.autocomplete = "off";
  for (const [ordinal, choice] of choices.entries()) {
    const option = element(doc, "option", choice);
    option.value = String(ordinal);
    select.append(option);
  }
  select.selectedIndex = index;
  return select;
}

export function placementView(root: HTMLElement) {
  const doc = root.ownerDocument;
  const surface = element(doc, "section");
  surface.className = "oc-placement";
  surface.setAttribute("aria-label", "Signing field placement");

  const header = element(doc, "header");
  header.className = "oc-placement-heading";
  const draft = element(doc, "span", "Draft");
  draft.className = "oc-placement-draft";
  const title = element(doc, "h1", "Place signing fields");
  const review = element(doc, "div");
  review.className = "oc-placement-review";
  header.append(draft, title, review);

  const status = element(doc, "p");
  status.className = "oc-placement-status";
  status.setAttribute("role", "status");
  status.tabIndex = -1;

  const toolbar = element(doc, "div");
  toolbar.className = "oc-placement-toolbar";
  const body = element(doc, "div");
  body.className = "oc-placement-body";

  const preview = element(doc, "section");
  preview.className = "oc-placement-preview";
  preview.setAttribute("aria-label", "Reviewed document");
  const caption = element(doc, "h2");
  const pageScroll = element(doc, "div");
  pageScroll.className = "oc-placement-scroll";
  pageScroll.tabIndex = 0;
  pageScroll.setAttribute("role", "region");
  pageScroll.setAttribute("aria-label", "Page preview");
  const pageSurface = element(doc, "div");
  pageSurface.className = "oc-placement-page";
  const artwork = element(doc, "div");
  artwork.className = "oc-placement-artwork";
  const overlay = element(doc, "div");
  overlay.className = "oc-placement-overlay";
  overlay.setAttribute("aria-hidden", "true");
  pageSurface.append(artwork, overlay);
  const placeholder = element(doc, "p");
  placeholder.className = "oc-placement-placeholder";
  pageScroll.append(pageSurface, placeholder);
  preview.append(caption, pageScroll);

  const inspector = element(doc, "aside");
  inspector.className = "oc-placement-inspector";
  inspector.setAttribute("aria-label", "Field controls");
  body.append(preview, inspector);
  surface.append(header, status, toolbar, body);
  root.replaceChildren(surface);

  return {
    artwork,
    caption,
    inspector,
    overlay,
    pageScroll,
    pageSurface,
    placeholder,
    review,
    status,
    toolbar,
  };
}
