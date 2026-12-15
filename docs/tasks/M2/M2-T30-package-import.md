# M2-T30 Review and import official OCF file sets

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T30-package-import |
| Base | milestone/M2 |
| Depends on | T12, T28, T29, T77 |
| Requirements | EQ-1, EQ-2, EQ-11, REC-8 |
| Security-sensitive | yes |

## Goal

Let authorized users propose a bounded official package and review the validated result before any ledger posting.

## Scope

Web Equity import flow, request adapter, fixtures, tests and docs/ocf-import.md. Include the T29 authorized queue’s submission ID display and tests for reconciliation. Only use the approved posting path. No generic attachment parser.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use explicit file selection for an OCF package and manifest. Validate file names, bytes, encoding and size before processing. Never follow external paths or render document HTML. Use the worker’s authoritative validation and give safe actionable failures. Show the effect of the proposed import and require T29 human review. Reject mismatched issuer or conflicting IDs without partial writes.
- [ ] Test a real synthetic import through approval, unsupported and hostile file cases, extra precision, duplicate and changed data, wrong roles, refusal and cancellation. Document supported format, size and import semantics.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T12, T28, T29.

- todo — Use T77 for authenticated proposal submission. The browser must preserve exact package bytes.

- todo — Ready after T29. Use /equity/import with explicit selection of manifest and sibling JSON files, preserving exact bytes. Use T77 and the T29 /equity/review queue. T35 owns the dashboard.

- in_progress — Assigned /equity/import OCF file set selection and exact authenticated submission through T77. Verify import via T29 /equity/review and the real worker. Keep the dashboard separate.

- in_review — PR #216 at 114dafb. Hosted run 49535883236 passed. Fresh independent review assigned.

- changes_requested — Round 1 requested changes to distinguish invalid packages from uncertain submissions and reconcile the exact submission after cancellation or acknowledgement loss. Fix queued pending transport and retry analysis.

- changes_requested — Allow the current T29 administrator queue to display each exact submission ID alongside its request ID. Use T69 on the verified snapshot before dispatch to distinguish invalid history without trusting HTTP errors. Keep post-dispatch uncertainty, bind explicit retries to the same input and selection across reloads and cover live cancellation and acknowledgement loss.

- changes_requested — First fix assigned on PR #216 at 114dafb. Verify history before dispatch and support exact retry and administrator reconciliation without duplicating proposals.

- in_review — PR #216 at 5cfc5e8. Hosted run 49542115791 passed. Independent round 2 review assigned for pre-dispatch validation and exact submission recovery in the same tab.

- changes_requested — Round 2 verified original retry fixes. Second fix queued for compact extensionless export names and status-neutral receipt confirmation after rejection.

- changes_requested — Second fix assigned at 5cfc5e8. Accept compact export filenames within the decoder contract. Verify an exact retry after rejection without claiming the request remains pending.

- in_review — PR #216 at bfb05da. Hosted run 49545778012 passed. Round 3 assigned for compact filename acceptance and exact request receipt recovery after rejection.

- in_review — APPROVE. Hosted run 49545778012 passed. Round 3 verified compact names and exact bytes, missing-reference rejection, active cancellation and recovery of the same request ID after administrator rejection. Submission IDs are visible to the authorized queue.

- done — PR #216 squash-merged at fd68687. Round 3 verified compact names and exact bytes, missing-reference rejection, active cancellation and recovery of the same request ID after administrator rejection. Submission IDs are visible to the authorized queue.
