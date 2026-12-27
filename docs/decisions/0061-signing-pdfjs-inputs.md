# 0061 Qualify PDF.js inputs for sealed rendering

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T90 review](../reviews/tasks/M4-T90.md) |
| Proposed by | M4-T90 executor |
| Task | [M4-T90](../tasks/M4/M4-T90-pdf-browser-tools.md) |

## Context

[ADR 0028](0028-signing-pdf-tools.md) requires matched native parser and renderer workers,
a sealed display adapter and local assets. PDF.js supplies all three module inputs.
The stock adapter can continue through frame graphics and fake parser paths.

## Decision

Keep `pdfjs-dist@6.5.438` as the exact signing development dependency. Use its modern
display, parser and renderer artifacts as the byte-checked upstream reference, paired
with source tag `v6.5.438` at `0a4153349dc473ba950fc17941c5ca7eda43c1de`. This is the
current stable release at qualification, matches the ADR pin, supports Node 24.23.0
and meets the workspace's release-age and licence requirements for development inputs. The
[qualification guide](../signing-pdfjs.md) records the integrity, notices, optional
native closure and controls required in the sealed patch.

## Alternatives considered

- Use the stock webpack entry. It starts a parser worker but provides neither the
  supplied-port readiness proof nor the renderer graphics rejection path.
- Start from a legacy or minified release artifact. The inspectable modern modules
  match the tagged patch sources and the selected browser entry points.

## Consequences

Production activation requires a separately packaged and qualified build of all
three patched modules, without stock fallback paths or remote asset loading.
The initial candidate admits only data it can process from its checked local inputs.
Preserve Apache-2.0 and relevant third-party notices, retain the exact source and
patches, and exclude native canvas, unqualified data and scripting from the deployed
browser asset set. Development verification needs neither a PDF nor a browser.
