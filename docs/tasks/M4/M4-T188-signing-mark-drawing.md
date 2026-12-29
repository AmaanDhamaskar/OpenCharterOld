# M4-T188 Encode the exact clipped drawing for each authorized field stencil

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T188-signing-mark-drawing |
| Base | milestone/M4 |
| Depends on | T85, T86, T133, T134, T145, T150 |
| Requirements | SIG-1, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Prepare the canonical T86 page additions for a single signer's checked preview without revealing values or changing the accepted background.

## Scope

Internal browser-compatible TypeScript and tests in packages/signing/src/pdf/ plus docs/signing-marks.md. Use the checked T134 stencil construction and T85 measurements under the T150 clearance boundary. No public exports, new dependencies, PDF loading by a writer, UI, storage, signing, delivery or release.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Make the checked drawing handoff single-use. Release exact mask bytes to the trusted writer once only. No later read may return bytes, including after a same-length pixel or padding change. Test this and preserve reentrancy, cancellation and cleanup checks through the end of custody. Update repeated-read tests for the new contract without losing their coverage. Document the writer's exclusive custody and mandatory invalidation.
- [ ] Deliver cancellation to the trusted renderer through a private signal independent of public signal dispatch. With the first render awaiting cancellation, prove that revocation settles the trusted adapter, clears the observation and withholds all later calls even with stopped propagation or throwing public dispatch. Keep the original signal identity for the review binding. Document the adapter's cleanup and deadline obligations.

- [ ] Make the drawing job and the T150 pass it starts share one authoritative revocation boundary. Recheck before every page dispatch, after asynchronous work and before caching. Revoke on the first page in a test. Clear that observation, withhold later calls and leave no reusable clearance.
- [ ] Own cancellation and cleanup inside trusted code. The contract may require a dedicated platform signal created by a private job owner before normalization or reopening. Make cleanup independent of caller-controlled event dispatch, including an overridden throwing dispatch method and stopped propagation. Preserve identity and denial guarantees, test cancellation and shadowed getters at the declared Node 24 floor and on the pinned CI runtime, and keep browser isolation. For floor testing only, a focused synthetic CI job in .github/workflows/verify.yml with the repository's existing pinned actions, read-only permissions and no secrets is in scope. Keep all existing checks and runtime pins.
- [ ] Check immutable review data independently of T16 canonicalization. Preserve original review identity and require the same validated projection. Include a frozen original review with an uppercase GUID.

- [ ] Bind the job to immutable reviewed data as well as immutable signer inputs. Reject mutable review data before authoring or use the exact privately held immutable review version with a trusted invalidation boundary. Preserve T84 and T145 review identity and T150 clearance. Use the private revocation state alone for all owned jobs, including fresh and reopened clearance, dispatch, caching and release. Keep the original signal for identity. Use native reads only for unowned platform signals. Cover the distinction on both CI Node versions, including a regression showing no public getter can run between the private check and release. Require prompt cleanup of previously returned masks on cancellation even when another listener stops propagation. Cover both round 4 findings and keep the earlier denial and cleanup guarantees.

- [ ] Create a single immutable job binding. Require fixed own data properties for the exact assignment, draft, review, normalized set and signal. Reject replaceable or accessor-based bindings before producing a drawing. Keep the independently verified signer coordinates immutable too. Capture the validated inputs in private job state and keep T17 draft immutability. Further edits or authority changes require invalidation before any new job. Never change signers on an existing job.
- [ ] On every release enforce T150 clearance and the job's independent cancellation or revocation state after all caller callbacks have finished. No final dependency on mutable request properties or caller-supplied accessors. Demonstrate that a callback trying to change the assignment during the final check cannot obtain stale marks. Cover denial before creation as applicable, invalidation during clearance and release, detached buffers and cleanup. Preserve the checks from both earlier fixes.

- [ ] Take the exact bound review, measured set, current assignment and valid T17 draft. Require the complete plan clearance for that binding, recomputing through T150 if needed. Derive only the authorized ordered T134 stencils. For each assigned document and page produce its exact ordered mask descriptors and clipped drawing operations per T86, with explicit empty results where applicable. Bind by reviewed ordinal, document version and page. Never include other assignments or raw values.
- [ ] Use exact PDF decimals for all coordinates, clips and half-point matrix translations, including fractional page height. Require canonical page-local names, mask polarity, padding and dimensions. Bound fields, mask bytes, objects, operators and stream lengths before allocating. Preserve the source buffers, invalidate on cancellation or a changed binding and release no partial result or private diagnostics.
- [ ] Test all five kinds, checked and unchecked boxes, multiple pages and scopes, empty projections, exact clips at fractional and touching edges, row padding, order, detached bytes, limits and stale or crossed inputs with independent expected operations. Document later serialization, independent readback, pixel and display checks. A projection grants no authority.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare exact mark operations for the checked preview writer.

- in_progress — Produce exact clipped operations for the assigned stencil preview over the cleared background.

- in_review — PR #580 at 1ba953f. Hosted run 52550225613 passed. Independent review assigned. Check exact authorized projections, clearance, budgets and invalidation.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #580. Detached mask cleanup can fail and a draft replacement during validation can return stale marks.

- changes_requested — Fix 1 assigned at 1ba953f. Use native mask access and cleanup, recheck current binding after draft validation and cover both with regression tests.

- in_review — PR #580 at 1a6f5f3. Hosted run 52558684544 passed. Independent review assigned. Round 2 checks mask cleanup and live binding after validation.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #580. A draft edit during a later entry snapshot can release earlier stale marks.

- changes_requested — Fix 2 assigned at 1a6f5f3. Use an immutable T17 draft binding or authoritative edit revision, preserving round 1 protections with tests.

- in_review — PR #580 at 2bf8bf5. Hosted run 52567018821 passed. Independent review assigned. Round 3 checks immutable T17 drafts, stale input handling and mask cleanup.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #580. The last input read can invalidate the earlier assignment check.

- changes_requested — Rewrite assigned at 2bf8bf5 after two fixes. Bind marks to one immutable, revocable drawing job on PR #580. I reread the diff and confirmed that any ordering of mutable property reads leaves an earlier check vulnerable to a later callback. Replace that input contract while preserving the existing scope and review record. A fresh reviewer must approve the complete change before merge.

- in_review — PR #580 at 81a6263. Hosted run 52576245651 passed. Independent review assigned. Round 4 reviews the rewritten job contract and release checks.

- changes_requested — REQUEST_CHANGES. Round 4 on PR #580. Review data can still change during clearance. Stopped abort propagation can leave masks uncleared.

- changes_requested — Revised job contract assigned at 81a6263 on PR #580. Require immutable review data and independent cancellation. I inspected the release path through both review readers. Their cancellation reads follow the review snapshot, and the shared listener can miss an abort. Extend the rewrite to cover both. Keep the complete review history and require fresh approval before merge.

- in_review — PR #580 at c904e2b. Hosted run 52585129853 passed. Independent review assigned. Round 5 checks nested review immutability and independent mask cleanup.

- changes_requested — REQUEST_CHANGES. Round 5 on PR #580. Revocation during clearance, cancellation across supported runtimes and canonicalized IDs require changes.

- changes_requested — Rewrite assigned at c904e2b on PR #580. Use a trusted cancellation owner for the entire drawing lifecycle. I confirmed that the T150 loop can outlive the drawing job, that the current API depends on signal dispatch and that the immutability comparison conflates original and normalized values. Change the ownership contract to cover the whole pass. Preserve earlier safeguards and obtain fresh independent approval.

- in_review — PR #580 at 23b55b1. Hosted run 52594997608 passed. Independent review assigned. Round 6 checks cancellation across the whole job, both Node versions and canonical review identity.

- changes_requested — REQUEST_CHANGES. Round 6 on PR #580. The renderer still relies on public abort dispatch. A second read can return altered stencil bytes.

- changes_requested — Rewrite assigned at 23b55b1 on PR #580. I confirmed that the renderer receives the exposed signal and that later reads check only the mask length. Require private renderer cancellation and a single-use drawing handoff to T193. Keep the earlier checks and require independent approval.

- in_review — PR #580 at 95d5426. Hosted run 52602435446 passed. Independent review assigned. Round 7 checks single-use custody, teardown and in-flight renderer revocation.

- in_review — Round 7 on #580 at 95d5426. Automated cybersecurity screening interrupted the reviewer after the independent rerun began. The same reviewer is limited to read-only review of the published changes and existing CI evidence, including job 162784748463. No approval yet.

- changes_requested — REQUEST_CHANGES. Round 7 on PR #580. The platform getter can run after the private revocation check.

- changes_requested — Revised cancellation contract assigned at 95d5426 on PR #580. I confirmed that an active owned job still consults the public signal after checking its private state. Use the owner as the sole source of cancellation for owned jobs. Fresh approval required.

- in_review — PR #580 at b7f7616. Hosted run 52611058491 passed. Independent review assigned. Round 8 checks private cancellation on every owned path and all earlier drawing requirements.

- in_review — APPROVE. Round 8 on PR #580. Round 8 approved. Immutable review and draft, private cancellation and one handoff of exact clipped masks. T193 must invalidate after writer custody.

- done — PR #580 squash-merged at 797fcc6. Round 8 approved. Immutable review and draft, private cancellation and one handoff of exact clipped masks. T193 must invalidate after writer custody.
