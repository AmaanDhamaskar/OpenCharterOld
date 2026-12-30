# M4-T223 Stage all checked standard candidates in reviewed order

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T223-signing-standard-set |
| Base | milestone/M4 |
| Depends on | T29, T40, T54, T79, T86, T88, T116, T218, T219, T220 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Make a private, revocable set from the independently verified standard slots belonging to one finalization attempt.

## Scope

Private TypeScript and tests in packages/signing/src/pdf/ and docs/signing-marks.md. Reuse T219 and T220, extending private evidence where needed. No persistent storage, public exports, issuance, deployment, grant changes, new dependencies or browser or sealed input.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind one authenticated frozen attempt, T79 review and complete T116 receipt history to every slot. Use the exact ordered document versions, same approved T218 submission evidence and same qualified runtime throughout. Independently check the attempt identity, owner, live deadline and cancellation through each wait. Reject missing, extra, duplicated, substituted or reordered slots. Accept only genuine checked evidence. Do not trust a caller assertion that a slot was checked.
- [ ] Use one cumulative residual budget. Account for all slot bytes, page visits, streams, objects, operators, pixels and retained buffers at each step, including repeated clearance passes. Stage only one slot at a time. Preserve T29 limits and the T88 transfer and process ceilings. Keep each exact PDF bound to T40 coverage, the blank reservation and checked pixels. A single-use private result must remain revocable. No usable prefix or artifacts after failure.
- [ ] Exercise real synthetic two-director two-document candidates and independent observations, changed receipt or review, crossed attempt, reordered, missing or duplicate slot, exhausted aggregate budget, late cancellation, runtime change, replay and owner retirement. Document what the locked service, actual renderer, approved certificate issuer and final publication must still verify. Preserve Spleen notices.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Revised scope after round 3

The original acceptance criteria and the approved behavior of the earlier fixes still apply. Limit this implementation to the following two changes in the private PDF path and their tests and documentation.

- [ ] Propagate the current attempt, qualified runtime and deadline guard into the T145 and clearance image decoders for both write and readback. Check at internal wait boundaries, before allocating, consuming further input or handling decoder output. Stop and clear retired work. Test a runtime or attempt change during pending image reads and during inflation, with no further work or staged result.
- [ ] Budget every actual candidate object scan before the scan, including the two T40 traversals. Bound each parser by the authorized count and carry the debit through later phases and slots. Preserve independent readback and coverage of the correct bytes before and after finalizing the range. Check exact fit and one fewer object with synthetic multi-document candidates. Explain how the limits apply to each phase.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Join T220 slots under one approved history, cumulative budget and finalization attempt.

- in_progress — Stage verified standard slots under a single frozen attempt with cumulative limits and complete-set revocation.

- in_review — PR #617 at 58b246c. Hosted run 52761233227 passed. Independent review assigned. Verify cumulative working and rendering limits, frozen approval and owner identity, revocation and full-set staging.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #617. The consumer retains raw PDFs after retirement. Render visits, reopen work and runtime checks need stronger coverage.

- changes_requested — Fix 1 assigned at 58b246c. Keep access revocable through consumer settlement. Reserve every reopen and render visit, and recheck the runtime and attempt through digest work.

- in_review — PR #617 at e8ee453. Hosted run 52770487217 passed. Independent review assigned. Recheck revocation during consumption, process reservation, reopened work, paired render charges and the live runtime during digest.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #617. Uncharged allocation peaks and clearance decodes, transferable PDF reads, retained backgrounds and stale digest work.

- changes_requested — Fix 2 assigned at e8ee453. Resolve all five findings with focused regressions and update the private T40 and T145 helpers as needed. Keep the whole handoff under revocable ownership.

- in_review — PR #617 at 2c3534a. Hosted run 52779627924 passed. Independent review assigned. Recheck all five fixes. Both native PDF inspector lanes passed.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #617. The live guard stops outside inflation and one object charge covers four layout scans.

- changes_requested — Under ORCHESTRATION §4, I reviewed the full diff and the underlying helpers after two fixes. The clearance path at streams.ts resumes an image read with only the signal check, and T145 brackets the entire inflate. I also traced readPdfLayout through the writer, readback and both seal-location calls. These paths can continue after authority changes or exceed the stated scan budget. I chose a focused rewrite because the lease, custody and five previous fixes passed review, and neither remaining issue is safe to waive. Keep PR #617 open and require another independent review.

- changes_requested — Rewritten after round 3 and assigned at 2c3534a. Require live checks inside decoders and reserve each actual object scan.

- in_review — PR #617 at 58a38c0. Hosted run 52787859476 passed. Independent review assigned. Review the rewritten scope covering live decoder checks and four exact object scans per candidate.

- changes_requested — REQUEST_CHANGES. Round 4 on PR #617. Revised decoder and scan checks passed. The worker can still construct stencils after losing authority while awaiting clearance.

- changes_requested — Revised scope fix 1 assigned at 58a38c0. I confirmed that drawing resumes with only the child state checked. Recheck the live guard before stencils in both phases and test that construction never starts on retirement.

- in_review — PR #617 at 399971c. Hosted run 52796083386 passed. Independent review assigned. Recheck post-clearance retirement in both phases. The x86-64 qpdf check passed on rerun.

- in_review — APPROVE. Round 5 on PR #617. Round 5 approved after rewrite. The complete synthetic set keeps a revocable lease and checks authority during decoding and before stencil creation. Service and renderer qualification remain.

- done — PR #617 squash-merged at c269e18. Round 5 approved after rewrite. The complete synthetic set keeps a revocable lease and checks authority during decoding and before stencil creation. Service and renderer qualification remain.
