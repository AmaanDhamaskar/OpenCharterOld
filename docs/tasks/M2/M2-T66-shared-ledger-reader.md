# M2-T66 Reuse the verified ledger snapshot in the worker

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T66-shared-ledger-reader |
| Base | milestone/M2 |
| Depends on | T25, T26 |
| Requirements | EQ-1, EQ-2, EQ-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give web and worker one implementation of the T25 read protocol. Keep caller-specific session setup separate.

## Scope

Extract the shared T25 validation, paging and snapshot checks to a dedicated server subpath of packages/core. Retain the web entry and tests. Add an internal worker reader for the verified T26 grant, tests and docs/equity-reading.md. No package root exports or runtime registration.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Recheck the exact live bearer and matching current grant around the snapshot. Use caller RLS and explicit company and user filters, no service role. Preserve T25 row, byte, exact number, Content-Range, version, deadline and consistency checks, including the web workspace check. Support cancellation from T26. No credential serialization, logs, redirects or client imports.
- [ ] Run the original T25 tests unchanged in coverage. Test the worker reader with head changes, mid-read revocation, bearer and grant changes, spoofed roles, tenant mismatch, truncated pages, deadline, cancellation and malformed data. Verify native Node 24 import.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T25, T26.

- in_progress — Executor assigned shared server ledger snapshot checks and worker reader. Preserve the web session checks and exact T25 paging and verification. T73 adds evidence separately.

- in_review — PR #138 at 810f3f7. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49321590576 passed. Web and worker allow and deny tests, Node 24 imports and root export checks passed.

- done — PR #138 squash-merged. Shared ledger reader approved in round 1. Worker checks exact bearer and grant. T73 covers posted evidence.
