# M4-T75 Check the admitted standard PDF independently with pikepdf

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T75-pdf-inspector-agreement |
| Base | milestone/M4 |
| Depends on | T61, T74, T94, T99 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Fail before drawing when the independent inspector disagrees with the exact validated T61 source snapshot.

## Scope

Only a private bounded inspector under apps/worker/src/signing/, its scripts/signing/ checks, T73 workflow and docs/signing-inspector.md. No production launcher, network, storage or changes to source admission.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Before native open validate a bounded single classic xref and closed trailer on the same bytes. Disable xref streams explicitly. Reconcile with the independent native reading after open. Verify with inert small controls that prohibited structures never reach the native parser.
- [ ] Distinguish literal detached null values from missing objects or indirect references using the verified layout. Cover positive T61 frames with a detached null and nested direct nulls, and rejection controls for disallowed references on both architectures. Preserve every earlier check.
- [ ] Use the T99 decoder to obtain the exact T94 source and expected facts. Independently derive the facts again with pikepdf. Require the same document content and order. Reject malformed, ambiguous, incomplete, trailing and oversized data before use. No file paths or arbitrary options from input. Run the pinned pikepdf with recovery disabled. Reject syntax issues, warnings, encryption, unexpected object identities, disallowed structure and conflicting page order, effective boxes, rotation, resource or stream interpretation. Keep the T61 positive checks mandatory.
- [ ] Check all pages and the exact permitted object set before success, preserving T29 and T48 budgets. Suppress parser messages, raw inputs and identifiers on every failure path. Document which checks are independent, the required upstream evidence and remaining renderer and isolation gates.
- [ ] Exercise real T61 examples in the offline T74 runtime, including two pages, cropped rotated pages, shared resources and static text. Reject changed input, mismatched claims, syntax warnings, active content, extra revisions, oversized and partial frames. Assert the fixed failure surface and absence of content in diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Require independent interpretation of the exact checked source before rendering.

- todo — Also depends on M4-T94. Use T94’s bounded private exchange and real admitted synthetic controls.

- todo — Verify pikepdf interpretation against the exact frame emitted by T94.

- todo — T99 owns frame validation and synthetic transport. T75 must compare every decoded fact to an independent reading of the actual PDF.

- in_progress — Compare T99 facts with an independent pikepdf reading of the actual PDF in both native offline lanes. Keep rendering disabled.

- in_review — PR #484 at b0a2637. Hosted run 52143663826 passed. Independent review assigned. Inspector 52143663765 and CMS receipt 52143663778 passed on both architectures. Synthetic fixtures only until T82.

- changes_requested — Round 1 on PR #484. Fully overridden boxes bypass the shape check. Repeated validation of one shared font can exhaust work for admitted inputs.

- changes_requested — Fix 1 assigned at b0a2637. Check declared shapes separately from effective geometry. Cache indirect fonts while keeping alias charges and add positive and negative synthetic controls on both architectures.

- in_review — PR #484 at ecc0835. Hosted run 52148088696 passed. Independent review assigned. Round 2 checks overridden boxes and 32,000 aliases. Inspector 52148088726 and CMS receipt 52148088707 passed on both architectures.

- changes_requested — Round 2 on PR #484. The inspector repeatedly processes one shared indirect ProcSet array, rejecting permitted T61 sources.

- changes_requested — Fix 2 assigned at ecc0835. Validate indirect ProcSet once per identity, charge every reference and qualify a high-reuse fixture. Check analogous shared resource accounting against T61.

- in_review — PR #484 at 258ff42. Hosted run 52152186280 passed. Independent review assigned. Round 3 covers high reuse of ProcSet and font maps. Inspector 52152186297 and CMS receipt 52152186317 passed on both architectures.

- changes_requested — Round 3 on PR #484. Classic xref validation happens after native open. Detached nulls lose their identity.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified both paths at 258ff42. The serialized layout must establish the classic profile before native work and retain identity when pikepdf represents null as None. Reassign those two gaps on PR #484.

- in_review — PR #484 at a57b94f. Hosted run 52156932653 passed. Independent review assigned. Round 4 covers preflight before native open and detached nulls. Inspector 52156932658 and CMS receipt 52156932736 passed on both architectures.

- changes_requested — Round 4 on PR #484. The duplicate-key test now stops before native parsing and no longer demonstrates warning rejection.

- changes_requested — Rewritten task fix 1 assigned at a57b94f. Add an inert native warning fixture that passes serialized preflight and demonstrates rejection and silent diagnostics through the agreement gate on both architectures.

- changes_requested — PR #484 at 580050c. An automated safety check interrupted the executor after its synthetic warning test commit. Reassigned the executor to read-only CI status verification. No further changes requested pending those checks.

- in_review — PR #484 at 580050c. Hosted run 52161201706 passed. Independent review assigned. Round 5 covers the native warning regression test. Inspector 52161201729 and CMS receipt 52161201734 passed on both architectures.

- in_review — APPROVE. Hosted run 52161201706 passed. Round 5 approved. Classic xref preflight, independent pikepdf agreement and native warning denials passed on both architectures. Synthetic inputs only until T82.

- done — PR #484 squash-merged at 4144026. Round 5 approved. Classic xref preflight, independent pikepdf agreement and native warning denials passed on both architectures. Synthetic inputs only until T82.
