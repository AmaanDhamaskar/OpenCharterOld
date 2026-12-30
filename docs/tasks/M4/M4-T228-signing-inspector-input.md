# M4-T228 Feed the native inspector from the independent preflight on bounded private pipes

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T228-signing-inspector-input |
| Base | milestone/M4 |
| Depends on | T61, T94, T99, T131, T139, T149, T164, T200 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Exercise real T139 and T149 production of each ordered projection through T200 without relying on fixture files for interprocess handoff.

## Scope

Extend the private apps/worker/src/signing/pdf_qpdf_native_* and scripts/signing/pdf_qpdf_native_* family and docs/signing-inspector-release.md in the existing synthetic T138 qualification sandbox. Reuse the dependency-free preflight. No new dependencies, network, secrets, user data, deployment activation, renderer changes or release approval.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a private fixed descriptor contract between the trusted synthetic parent, dependency-free preflight and native inspector. Supply independent T200 job and slot expectations from the parent. Consume the original T94 bytes and matching T149 projection one slot at a time through actual bounded pipes. Check lengths before allocation, all existing balances, exact EOF, child status, single-use job binding and no usable prefix before accepting the job.
- [ ] Enforce a common absolute monotonic deadline and cancellation during waits and partial transfers. Account for child blockage, closed pipes, pending trailing data and output backpressure. Retire the entire job and close descriptors and reap children on every outcome. Keep raw bytes, private diagnostics and paths out of output. Document parent trust, descriptor ownership, memory bounds, deployment and remaining release checks.
- [ ] Exercise actual ordered synthetic T61 and T94 inputs on both native targets. Include fragmented reads, early and extra data, wrong slot, late failure, blocked input or output, child failure and cancellation. Check termination and no partial results. Preserve all existing native and baseline checks, licence notices and T82 denial.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Connect the two independent synthetic inspector processes before integrating with the renderer.

- in_progress — Qualify the ordered T139 and T149 handoff into the native T200 inspector over bounded pipes. Keep deployment disabled.

- in_review — PR #625 at bc59617. Hosted run 52820922009 passed. Independent review assigned. Check bounded synthetic IPC and native agreement. T82 staging remains denied.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #625. Clock sampling can shorten the deadline. The controls leave cancellation and short reads ambiguous.

- changes_requested — Fix 1 assigned at bc59617. Use the same absolute monotonic instant throughout, isolate cancellation from EOF and observe an actual short native read. Clarify descriptor ownership.

- in_review — PR #625 at dc9fd5f. Hosted run 52829836033 passed. Independent review assigned. Review the common monotonic deadline and independently observable cancellation and short reads.

- in_review — APPROVE. Round 2 on PR #625. Round 2 approved. Both architectures passed the ordered pipe, cancellation and short-read controls under the common deadline. Synthetic qualification only.

- done — PR #625 squash-merged at af3fab1. Round 2 approved. Both architectures passed the ordered pipe, cancellation and short-read controls under the common deadline. Synthetic qualification only.
