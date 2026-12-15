# OpenCharter design guidelines

OpenCharter should feel like a calm, precise native tool for serious records. Three references set
the direction. Apply their principles; do not copy their assets.

| Reference | What we take from it |
| --- | --- |
| Apple's design language ([Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)) | Content first, clear hierarchy, restrained chrome, depth through layering and translucency used sparingly, system typography, consistent navigation, excellent keyboard and accessibility behaviour |
| Google's design language ([Material Design 3](https://m3.material.io/)) | A token system (color roles, type scale, shape scale, elevation), state layers for interaction feedback, adaptive layouts by window size, motion defined by tokens |
| [Stageshow](https://benji.org/stageshow) by Benji Taylor | How to illustrate the product: simplified UI that still reads as real, framed with intent, where every motion has a cause |

## 1. Principles

1. **The record is the interface.** Tables, documents and timelines take the space. Chrome recedes.
2. **One accent, quiet greys.** Color carries meaning (status, selection, the one primary action),
   never decoration.
3. **Everything shows its source.** A number, a deadline or a finding always offers a way to the
   document or rule behind it.
4. **Drafts look like drafts.** Agent output and unconfirmed extractions are visually distinct from
   confirmed records until a person approves them.
5. **Motion explains.** Animation shows where something came from or went. Nothing moves for effect.
6. **Dense when working, spacious when reading.** Data tables are compact; documents and settings
   breathe.
7. **Plain words.** Labels say what things are. No marketing tone, no exclamation marks, no emoji.

## 2. Tokens

Define tokens once in `packages/ui/tokens` and expose them as CSS variables and Tailwind theme values.
Use Material 3's role-based structure with an Apple-like visual result.

- **Color roles:** `surface`, `surface-raised`, `surface-sunken`, `outline`, `outline-subtle`,
  `text`, `text-secondary`, `text-tertiary`, `accent`, `on-accent`, `success`, `warning`, `danger`,
  `info`, plus `-container` variants for tinted backgrounds. Light and dark themes from day one.
- **Neutrals:** a cool grey ramp. Dark mode uses layered greys, not pure black.
- **Accent:** one hue, chosen in M0 and recorded in `docs/decisions/`. Suggested starting point: a
  deep ink blue. Status colors are reserved for status.
- **Typography:** the system font stack (`system-ui, -apple-system, "Segoe UI", Roboto, ...`) so the
  app feels native on each platform. Do not bundle San Francisco. Monospace stack for identifiers.
  Tabular numerals for every numeric column.
- **Type scale:** 12, 13, 14 (body), 16, 20, 24, 32. Two weights in normal use: regular and semibold.
- **Spacing:** 4-pixel base grid; common steps 4, 8, 12, 16, 24, 32, 48.
- **Shape:** radius 6 (controls), 10 (cards, inputs groups), 14 (sheets, dialogs), full (pills).
- **Elevation:** three levels only: flat with hairline border, raised (popovers, menus), overlay
  (dialogs, sheets). Shadows are soft and low contrast.
- **Translucency:** allowed for the sidebar, toolbars and overlays with a backdrop blur. Never behind
  body text or tables. Provide a solid fallback when the user prefers reduced transparency.
- **Motion tokens:** durations 120 ms (state), 200 ms (enter and exit), 320 ms (layout); one standard
  easing curve and one spring preset. All motion honours `prefers-reduced-motion`.

## 3. Layout

- **App shell:** left sidebar (company, workspaces, vault, inbox), top toolbar (breadcrumb, search,
  command palette, agent toggle), content area, optional right inspector, optional agent panel.
- **Adaptive:** three window classes following Material's approach: compact (single column, bottom or
  drawer navigation), medium (collapsible sidebar), expanded (sidebar plus inspector).
- **Page pattern:** title row with the primary action at the right; filters under the title; content;
  no nested cards.
- **Detail pattern:** a record opens in an inspector or a full page with tabs for overview, documents,
  activity and links.
- **Sheets and dialogs** for focused tasks; never stack more than one.

## 4. Components

Build on accessible primitives (Radix) and Tailwind in `packages/ui`. Minimum set for M0:
button, icon button, input, textarea, select, combobox, checkbox, switch, radio, date picker, tabs,
segmented control, table (sortable, sticky header, row selection, column sizing), badge, status pill,
avatar, tooltip, popover, menu, dialog, sheet, toast, empty state, skeleton, breadcrumb, sidebar,
command palette, file dropzone, document viewer, timeline, stat tile, citation chip, approval card,
finding card.

Product-specific components and their rules:

- **Citation chip:** small pill naming the source (document title and page, ledger line, rule id).
  Clicking opens the source at the cited place.
- **Approval card:** what will happen, to what, on whose authority, with what evidence; primary
  action "Approve", secondary "Edit", tertiary "Reject". Never pre-selected, never auto-dismissed.
- **Finding card:** severity, title, evidence, deadline, proposed next step, owner. Dismiss requires
  a reason.
- **Draft treatment:** dashed outline and a "Draft" or "Suggested" label for anything unconfirmed.
- **Cap table:** frozen first column, grouped by class, totals row, percentage bars as quiet inline
  marks, a date control for "as of".
- **Simulator:** on wide layouts, place inputs at the left and before and after ownership at the
  right. On compact layouts, stack the inputs above the results and make wide tables scrollable by
  keyboard. Editing inputs clears that form's previous calculation. On successful confirmation, show
  the newly calculated table with its exact values on first paint, without displaying digits from
  the previous run or intermediate values. Apply the same first-paint rule to authorized saved and shared
  scenario results. [Decision 0018](decisions/0018-simulator-results.md)
- **Document viewer:** page thumbnails, search, extracted fields in a side panel with source
  highlights. For [audited vault review](decisions/0011-term-decisions.md#audited-page-navigation),
  show the page number, total and previous and next controls. Search only the loaded page.
  Open citations at the exact highlighted passage without preloading thumbnails.

Icons: one open-licensed set (for example Lucide), 1.5 px stroke, used consistently. Do not use
Apple's SF Symbols or other proprietary icon sets.

## 5. Interaction

- Full keyboard support. Command palette on Cmd or Ctrl + K. Shortcuts shown in tooltips and menus.
- Hover, focus, pressed and selected states use state layers (a translucent overlay of the content
  color) so they work on any surface.
- Destructive and effectful actions require an explicit confirmation that restates the effect.
- Optimistic UI only for reversible actions. Ledger, approval and signing actions wait for the server.
- Loading uses skeletons that match the final layout. Agent work shows its current step.
- Empty states explain what the area is for and offer the first action.

## 6. Motion

Adopt Stageshow's rule for all motion in the product: every motion has a cause.

- Elements enter from where they were triggered and leave toward where they went.
- Parts stay mounted during transitions so they move instead of popping.
- Groups stagger slightly; nothing loops unless it represents ongoing work.
- For an in-place update to an already visible value, roll only the digits that change. Show the
  final value immediately when the user prefers reduced motion.
- No motion on first paint of data tables, including a fresh table after simulator confirmation or
  authorized replay.

## 7. Product illustrations (Stageshow)

Use the Stageshow agent skill for faux-UI illustrations on the README, the landing page, onboarding
and feature empty states.

```
npx skills add benjitaylor/skills --skill stageshow
```

Follow its principles:

- The illustration reads as the real product, simplified to what the viewer needs.
- Show only the words the story needs; use placeholder lines for the rest.
- Crop deliberately; windows may run off the frame.
- Keep the product as the focus; few annotations.
- Quiet greyscale with the one accent. Map OpenCharter tokens (color, type, radius, spacing) into it.
- Loops end where they began.
- Run its verification scripts (frame contact sheets, jump detection, text-fit checks) before
  committing an illustration.

Illustrations use the fictional demo company only. Never show real names, real investors or real
numbers.

## 8. Accessibility

- WCAG 2.2 AA contrast in both themes.
- Visible focus rings on every interactive element.
- All functionality reachable by keyboard; logical focus order; focus returned after dialogs close.
- Tables have proper headers; charts have text alternatives.
- Respect reduced motion, reduced transparency and increased contrast preferences.
- Text resizes to 200% without loss of function.

## 9. Voice

- Sentence case everywhere.
- Say what the system knows and how it knows it: "Form D due 14 Jan (first sale recorded 30 Dec)".
- Never state legal conclusions. Prefer "to review with counsel" to "you must".
- Dates are unambiguous (`14 Jan 2027`). Currency and share counts are fully formatted.

## 10. Screens to design first (M0 to M3)

Sign-in, setup wizard, app shell, inbox (approvals and findings), vault list and document viewer,
company profile, cap table, transaction detail, simulator, agent panel.
