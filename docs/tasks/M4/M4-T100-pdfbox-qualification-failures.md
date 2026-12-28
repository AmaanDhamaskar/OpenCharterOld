# M4-T100 Distinguish transient PDFBox downloads from permanent qualification failures

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T100-pdfbox-qualification-failures |
| Base | milestone/M4 |
| Depends on | T57, T63, T68, T81 |
| Requirements | SIG-5, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Follow up on the repeated x86-64 downloads in M4-T97 [verify](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52228427874) and [CMS receipt](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52228427858). Keep the native PDF checks reliable under intermittent download failures without masking a bad artifact, writer timeout or oversized response.

## Scope

Only scripts/signing/pdfbox_runtime.py, test-pdfbox-runtime.py, test-cms-receipt.py, directly related synthetic controls in scripts/signing/ and docs/signing-pdfbox.md or docs/signing-cms.md. Preserve pins, origins, size limits, verified TLS, permissions and job timeouts. No changes to production, issuer, secret scanning, workflows or downloaded artifacts.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Handle only well-classified transient download failures with bounded retry and backoff within a shared total time and byte budget. Keep maximum transfer size, per-attempt wall-clock limits and fresh output files. Fail closed on integrity, TLS, local I/O, invalid metadata, size or permanent errors. No arbitrary URL or diagnostic output. Never retry qualification after a successful download fails verification.
- [ ] Add deterministic controls for transient recovery, exhausted budget, cleanup, permanent errors and failed integrity after retry. Verify T57 setup and all negative tests remain mandatory. Document time, memory and transfer ceilings and commands for both native runtimes.
- [ ] Address the T81 follow-up on the T63 writer probe. Make the synthetic oversized writer exit cleanly before its timeout if left running. Prove the reader ends and reaps it due to overflow, separately from a genuinely stalled child. Keep fixed diagnostics. Run the PDFBox and CMS receipt qualifications on both architectures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T68 and T81 each needed a PDFBox download retry. Preserve separate evidence of timeout and overflow.

- todo — Prioritize after T97. Both x86-64 PDFBox downloads there also needed a retry on the unchanged head.

- in_progress — Qualify bounded recovery for transient downloads and distinguish overflow from timeout on both native architectures.

- in_review — PR #512 at a873616. Hosted run 52233842637 passed. Independent review assigned. Review the shared download budgets and independent evidence for writer overflow and timeout on each native host.

- in_review — APPROVE. Hosted run 52233842637 passed. Round 1 approved. Bounded download recovery, permanent failures and distinct writer overflow and timeout passed on both native platforms.

- done — PR #512 squash-merged at 8fea91c. Round 1 approved. Bounded download recovery, permanent failures and distinct writer overflow and timeout passed on both native platforms.
