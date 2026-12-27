# M4-T50 Bound decoded PDF streams before source rendering

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T50-pdf-stream-limits |
| Base | milestone/M4 |
| Depends on | T29, T39 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Reject unsupported encodings and out-of-budget stream expansion with the same rules in the browser and worker.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only stream admission, incremental decoding and docs/signing-pdf-streams.md. Use the T39 layout and the underlying reader snapshot. Support plain and single FlateDecode streams in the initial source subset, using verified built-in platform APIs. No external decoders or resource interpretation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Walk every actual stream, including otherwise unused objects. Check bounded raw and decoded per-stream and aggregate byte and work limits before delivering bytes. Process one stream at a time with bounded input chunks, output accounting, cleanup and cancellation. Reject extra filters, predictors and unsupported parameters. Require complete valid compressed framing with no ignored suffix, truncation or concatenated stream. Report unavailability safely if the required platform semantics are absent.
- [ ] Ensure partial work is never accepted as successful admission. Document concrete ceilings, how to discard failed output, allocation and runtime assumptions, reuse budgets and required isolated browser and worker checks. Keep page content parsing, image validation, cumulative drawing work and renderer agreement separate.
- [ ] Use actual synthetic stream payloads and T39 layouts for boundaries, multiple streams, malformed data, high expansion, extra members and trailing bytes, unsupported filters and parameters, cancellation, and fixed failures. Include a bounded way to test near-limit behavior without excessive CI allocations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Enforce stream expansion budgets independently of PDF renderer behavior.

- in_progress — Check all source streams against the validated snapshot. Require bounded plain and FlateDecode processing and exact compressed framing.

- in_review — PR #454 at c26122e. Hosted run 52070384761 passed. Independent review assigned. Check snapshot identity, all-stream byte and work ceilings, decoder qualification, complete framing and cancellation.

- changes_requested — Round 1 on PR #454. Decode-parameter alias and runtime-specific chunk accounting can disagree across renderers.

- changes_requested — Fix 1 assigned at c26122e. Reject DP and DecodeParms together. Base work accounting on deterministic units, retain the runtime safety bound and test both chunk sizes.

- in_review — PR #454 at 2feebfd. Hosted run 52073803002 passed. Independent review assigned. Round 2 checks the DP alias, deterministic work ceiling across native buffer boundaries and the full stream admission pass.

- changes_requested — Round 2 on PR #454. The native decoders can disagree on the history window declared by a zlib frame.

- changes_requested — Fix 2 assigned at 2feebfd. Require the same supported 32 KiB zlib window declaration before decompression in both paths. Update documentation and add bounded regressions.

- in_review — PR #454 at a383630. Hosted run 52077170499 passed. Independent review assigned. Round 3 checks the common 32 KiB history requirement and the full stream admission contract.

- in_review — APPROVE. Hosted run 52077170499 passed. Round 3 approved. Stream checks require a shared zlib history profile and deterministic accounting. Isolated runtime qualification still required.

- done — PR #454 squash-merged at 8203833. Round 3 approved. Stream checks require a shared zlib history profile and deterministic accounting. Isolated runtime qualification still required.
