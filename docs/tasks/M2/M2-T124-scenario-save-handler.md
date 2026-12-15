# M2-T124 Save validated private scenarios through the trusted worker

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T124-scenario-save-handler |
| Base | milestone/M2 |
| Depends on | T25, T26, T40, T66, T88, T92, T102, T115, T122 |
| Requirements | EQ-15, EQ-16, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Implement the internal worker save operation for the T102 private scenario contract with T40 recomputation. T125 owns registration and web integration.

## Scope

Worker scenario save handler and bounded Supabase adapter, tests and docs/scenario-save-handler.md. Reuse the existing authorized ledger reader and exact grant checks. No changes to startup, public package APIs, SQL, sharing, UI or ledger writes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the original bearer, default company, actor, exact live grant and management permission. Strictly parse a stable server-generated submission UUID, name, confirmed revision and T40 envelope. Use the complete authorized current ledger to verify the revision. Recompute ledger scenarios from the exact ordered OCF payloads, and hypothetical scenarios from explicit inputs only. Enforce T102 limits and deny malformed or unconfirmed terms before dispatch. Recheck authority before writing. Use only save_private_scenario with the restricted worker credential and minimal verified claims.
- [ ] Require normal commit mode and an exact UUID response. Independently reopen under the same caller to verify the durable name, revision, envelope and returned ID. Recheck authority before release. Keep ambiguous results distinct from definite denials. No silent retries. Use strict origin, response, size, timeout, cancellation and diagnostic protections. Test both opening modes, unsupported terms, wrong tenant, stale or changed authority, stale revisions, substituted receipts, failed recomputation, duplicate requests, rollback, partial reads and denied confirmation. Document T125 handoff and recovery.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate T102 restricted saves and T40 server validation from the private transport and T44 comparison pages.

- in_progress — Assigned internal T40 and T102 private save checks, recomputation and durable verification. Keep routing disabled until T125.

- in_review — PR #208 at bd51edf. Hosted run 49517532421 passed. Fresh independent review assigned.

- changes_requested — Round 1 found fractional user metadata rejects a valid session. Test an audited save followed by a denied reopen.

- changes_requested — Fix 1 assigned on bd51edf. Preserve strict identity validation and withhold confirmation on a 403 after commit.

- in_review — PR #208 at 2fc4766. Hosted run 49520233034 passed. Round 2 independent review assigned for Auth metadata handling and denied reopen.

- in_review — APPROVE. Hosted run 49520233034 passed. Round 2 verified T122 authority around T102 saves and caller-scoped reopen. A denied reopen withholds the ID without retry.

- done — PR #208 squash-merged at c9d1206. Round 2 verified T122 authority around T102 saves and caller-scoped reopen. A denied reopen withholds the ID without retry.
