# 0001 Licences

| Field | Value |
| --- | --- |
| Status | proposed (awaiting owner confirmation) |
| Date | 2026-12-01 |
| Decided by | owner |

## Context

OpenCharter is to be released as open source. Two things need a licence: the application code and
the investor dataset in `data/investors/`. The closest open-source projects in this space (Papermark,
Documenso, DocuSeal, Captable, Mike) use AGPL-3.0, so studying or adapting their code is only possible
under a compatible licence. Relicensing after outside contributions arrive is hard.

## Decision (proposed)

- Code: **AGPL-3.0-or-later**.
- Investor dataset: **CC BY 4.0**.
- Documentation: same as code.

## Consequences

- Anyone who runs a modified OpenCharter as a network service must offer their source.
- Dependencies must be AGPL-compatible; the licence check in CI enforces this.
- Dataset users must give attribution.

## Alternatives considered

- Apache-2.0 for code: simpler for adopters, but allows closed hosted forks and rules out borrowing
  from the AGPL projects above.
- CDLA-Permissive-2.0 or ODbL for data: both are designed for data; ODbL adds share-alike.

## Action when confirmed

M0 adds the verbatim licence texts (`LICENSE` at the root, `data/investors/LICENSE`) from the
official sources, adds SPDX identifiers to package manifests, and updates the README.
