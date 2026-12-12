# 0004 UI tokens and ink blue accent

| Field      | Value        |
| ---------- | ------------ |
| Status     | accepted     |
| Date       | 2026-12-12   |
| Decided by | orchestrator |

## Context

M0 needs a common visual language for the founder and operator workspaces. Controls must look and behave consistently in light and dark themes and remain legible when used densely.

## Decision

Use ink blue for primary actions, links, selection and keyboard focus. Light mode uses `#203e75` against cool neutral surfaces. Dark mode uses `#abc8ff` against layered greys. Each theme has its own on-accent and accent-container colors. Use the success, warning, danger and info roles to convey status alongside text.

The shared package uses Tailwind CSS 4.3.5 (MIT) and Radix UI 1.8.1 (MIT). Lucide React 1.85.0 supplies the icons at a 1.5 pixel stroke. Lucide uses the ISC license and retains the MIT attribution for Feather-derived icons. [Lucide license and attribution](https://lucide.dev/license)

The system font stack keeps self-hosted deployments free of font downloads.

## Consequences

Tailwind utilities and shared components resolve to the same theme roles. A system preference sets the theme by default and the app can set `data-theme` on the document root. Contrast tests cover text, interactive outlines, focus and status combinations in both themes. Motion tokens drop to zero for reduced motion, and overlays use a solid scrim for reduced transparency.

## Alternatives considered

Ink blue leaves green, amber and red free for status. A neutral accent would make the primary action and links harder to distinguish at a glance.
