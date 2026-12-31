# M4-T244 Require independent inspection of the same sources before the checked native draw

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T244-signing-inspected-draw |
| Base | milestone/M4 |
| Depends on | T61, T94, T114, T127, T186, T200, T211, T217, T228 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Join the two existing native qualification paths on the same synthetic documents. Prevent planning approval and drawing unless the independent ordered inspection succeeded for those exact bytes.

## Scope

Synthetic qualification only in apps/worker/src/signing/, scripts/signing/, .github/workflows/pdf-inspector.yml and docs/signing-poppler-probe.md. Keep separate network-free disposable processes, pinned builds, notices, original coverage and read-only CI. No dependency changes, release activation, public API, real data or uploads.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the existing T217 colored sources in order. Run real T61, T94, T228 including T139 and T200, T186 replay and T211 draw. Bind the exact checked descriptors, job, measured profiles, cancellation and deadline across inspection and a single grant. Require complete independent inspection before the grant. No caller-supplied acceptance flags. Keep all raw bytes, private records and diagnostics inside the qualified jobs.
- [ ] On x86-64 and arm64 require all five checked pages and exact pixels. Show no grant on late inspection disagreement, source order or digest mismatch, wrong job, failed inspection, cancellation and deadline. Preserve original draw, replay, backpressure and teardown controls. Discard provisional work on failure. Keep runtimes, working memory and channel sizes bounded.
- [ ] Record the actual native evidence, component licences, corresponding source and limits. Preserve T82 staging denial, the empty production approval list and the T114 release and deployment checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join T228 to the T217 and T211 synthetic source set on both architectures.

- in_progress — Exercise inspection through the checked native draw on the same synthetic T217 sources on x86-64 and arm64. Keep production use disabled.

- in_review — PR #655 at dd3ea2d. Hosted run 52974238347 passed. Independent review assigned. Both architectures passed the inspected draw for all five pages and seven refusal cases. Production use remains disabled.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #655. Cancellation could arrive after the final process check and still allow a successful receipt. The CPU limit is per process.

- changes_requested — Fix 1 assigned at dd3ea2d. Close the cancellation window through terminal receipt publication, test both native jobs and correct the CPU limit description.

- in_review — PR #655 at b922e15. Hosted run 52981370481 passed. Independent review assigned. Nine refusal cases and all five RGB pages passed on both native hosts, including cancellation around the receipt write.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #655. An interrupt after the final pending-signal sample can stay masked until a successful exit.

- changes_requested — Fix 2 assigned at b922e15. Bind cancellation to the coordinator’s single grant decision and exercise cancellation after the last supervisor check before exit.

- in_review — PR #655 at c27c1c2. Hosted run 52993217330 passed. Independent review assigned. Both architectures passed ten refusals including a cancelled supervisor that exited zero. Pinned Ubuntu notice fallback tested.

- in_review — APPROVE. Round 3 on PR #655. Round 3 approved. Both native architectures verified all five RGB pages and ten denials. T82 staging remains blocked.

- done — PR #655 squash-merged at e98fcde. Round 3 approved. Both native architectures verified all five RGB pages and ten denials. T82 staging remains blocked.
