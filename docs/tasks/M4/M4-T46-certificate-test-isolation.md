# M4-T46 Contain diagnostics and crash dumps in the certificate test suites

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T46-certificate-test-isolation |
| Base | milestone/M4 |
| Depends on | T23, T24, T25, T37 |
| Requirements | SIG-6, SIG-7, ADM-2 |
| Security-sensitive | yes |

## Goal

Apply the T37 fixture protections to earlier tests that generate disposable certificate or bundle material. The setup command already has a collector-aware guard. Its parent test runner and the T24 and T25 fixture binaries need equivalent protection.

## Scope

Only scripts/signing/ test harnesses and helpers, test-only files under packages/signing/native/, directly related docs and the signing job in .github/workflows/verify.yml if needed. Reuse the T23 and T37 protections where possible. Keep all existing checks and the production setup interface intact. No production authorization, service, real certificates, network changes or dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Before the T23 test harness, bundle and policy controls handle any fixture material, enforce protection for Linux file and pipe collectors, including inherited hard limits. Fail closed for unavailable or unsupported collector settings. Preserve protection for descendants across exec. Never modify system-wide settings. Use synthetic tests and no actual dumps.
- [ ] Keep fixture output and diagnostics private, including unexpected native failure output. Emit fixed messages only and verify that a synthetic sentinel cannot reach CI output on success or failure. Preserve bounded execution, cleanup and all existing positive and negative controls.
- [ ] Run the hosted native checks on the qualified runtime. Document how to run the protected fixture tests and how the harness handles unsupported hosts. Test eligibility checks without using real material or changing host policy.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T37 review prompted a check of T23 through T25. Apply collector-aware protections to the fixture runners.

- in_progress — Reuse T37 protections for T23 to T25 fixture runners. Verify synthetic failures and preserve the existing production setup checks.

- in_review — PR #436 at fbfd27f. Hosted run 52033407650 passed. Independent review assigned. Check collector guard, fixed diagnostics, inherited limits, fixture cleanup and retained controls.

- changes_requested — Round 1 on PR #436. Cancellation can orphan child processes and scratch. T23 launcher needs direct diagnostic containment tests.

- changes_requested — Fix 1 assigned at fbfd27f. Handle cancellation safely through launch and cleanup. Verify reaping and private workspace removal. Exercise both T23 launcher channels under success and failure.

- in_review — PR #436 at 8f9876e. Hosted run 52038587767 passed. Independent review assigned. Review cancellation handling and the T23 launcher controls alongside the complete fixture diff.

- in_review — APPROVE. Hosted run 52038587767 passed. Round 2 approved. Certificate fixtures contain diagnostics and reap descendants on cancellation before removing scratch.

- done — PR #436 squash-merged at d0b2a4d. Round 2 approved. Certificate fixtures contain diagnostics and reap descendants on cancellation before removing scratch.
