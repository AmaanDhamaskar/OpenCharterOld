# M4-T253 Exercise both required directors through committed standard signatures

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T253-signing-director-journey |
| Base | milestone/M4 |
| Depends on | T56, T66, T79, T95, T117, T199, T224, T234, T241, T249, T250 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Build the reusable isolated M4 exit case up to the second signature on an actual pending Governance consent.

## Scope

Synthetic test support and tests in scripts/db/ and packages/signing/src/, docs/signing-director-journey.md. Use the existing network-free isolated PostgreSQL harness. No changes to production logic, grants or migrations. Record missing capabilities separately.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Scope extension for this fixture only. In .github/workflows/verify.yml allow a nine-minute bound for the existing --signing-invitation-claims step including the two-director journey. Keep the 35-minute workspace cap and all step names, triggers, permissions, runtime deadlines, hard per-case limits and all test coverage unchanged. In .github/ci/test_prepare_race_image.py update only the matching invitation step timeout assertion from 6 to 9. Retain the exact command and workspace assertions. Document the observed failures and new cap in docs/signing-director-journey.md. Verify the full job on the revised head, including subsequent database, browser and race checks.

- [ ] Validate the committed submissions on a separately reopened copy of the same renditions with an independent T218 cancellation owner. Keep the exact stored review, committed receipts and protected fields. Give the exported callback the original, unclaimed T218 input. Prove a real drawing job can be created inside that callback and that a second claim fails. Release both owners on success or failure. Preserve all prior verification and isolation checks.

- [ ] Use two distinct current synthetic directors, exact appointments, separately protected contacts and delivery copies, T55 requirements and T56 link, T65 source versions, two real standard T71 encrypted PDF slots and a verified T66 and T79 commitment. Authenticate the exact T95 decision. Use T117 to compare both authoritative mailboxes. Keep fixture secrets and private material in memory with fixed diagnostics.
- [ ] Carry each signer through the authorized invitation, separate code, committed verification, disclosure, view, electronic consent and distinct standard signature with actual T10 audit under the established private service contracts. Verify the approval is pending at every step through the second receipt. Verify the independently read T231 prefix and exact evidence, one effect on replay and T218-compatible protected submissions. Make that fixture available to later finalization tests. Identify any simulated trust or user actions.
- [ ] Test out-of-order access, mismatched director or assignment, exchanged delivery contacts and contact replacement before dispatch, after invitation and after code issuance. Confirm failed operations cannot close the approval or create downstream receipts. Keep the fixture isolated and CI time bounded. Never reset, drop or truncate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Exercise the real pending linked approval up to finalization with synthetic signers.

- in_progress — Drive both directors through committed signing and checked T257 views of the same pending approval. Retain this synthetic case for the export test.

- in_review — PR #663 at 612af81. Hosted run 53148964692 passed. Independent review assigned. Check both directors on one linked consent, all four views, live mailbox replacements and T218 inputs.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #663. Post-code denial needs to exclude verification receipts. Concurrent fixture calls can overwrite shared resources.

- changes_requested — Fix 1 assigned at 612af81. Check all verification counts and challenge state on contact replacement. Prevent overlapping fixture calls from sharing mutable resources.

- in_review — PR #663 at 09a3a64. Hosted run 53154816831 passed. Independent review assigned. Check post-code denial against all verification counts and reject overlapping fixture calls before opening a session. Import boundary timeout passed on rerun.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #663. The exported director fixture deletes existing guest configuration in its caller.

- changes_requested — Fix 2 assigned at 09a3a64. Restore prior settings and absence on every path. Prove isolation with synthetic settings through the exported fixture.

- in_review — PR #663 at 24a5ed7. Hosted run 53162162894 passed. Independent review assigned. Check present, empty and absent caller settings through callback, simulated failure and teardown. The shared fixture retains T269.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #663. The fixture validates with the one-use T218 owner intended for finalization, leaving the callback unable to draw.

- changes_requested — Rewrite assigned at 24a5ed7 on PR #663. Give the callback an unclaimed drawing input for the exact committed submissions. I checked the fixture and T218 claim sites. The initial validation already claims the owner and the callback cannot use it again. The later exit test needs that first claim. Require fresh independent approval before merge.

- in_review — PR #663 at d3ea250. Hosted run 53168259162 passed. Independent review assigned. Check independent T218 validation and a successful first claim inside the exported callback, with both owners released.

- changes_requested — REQUEST_CHANGES. Round 4 on PR #663. T218 handoff passed. The expanded invitation suite exceeded the six-minute CI step limit twice and skipped later checks.

- changes_requested — Rewrite assigned at d3ea250 on PR #663. Bound the complete invitation and director suite under current hosted load. I checked the 95-second director run added within the existing six-minute CI step. Two independent reruns reached that outer limit. Preserve all inner timeouts and the overall workspace limit. Require fresh independent approval before merge.

- changes_requested — The workflow contract failed on 15707dd because it requires the former six-minute limit. The same executor will update only the expected step cap and verify all checks again.

- in_review — PR #663 at c09cb2c. Hosted run 53175854462 passed. Independent review assigned. Check the full director case with the nine-minute invitation step, matching assertion, original workspace cap and subsequent checks.

- in_review — APPROVE. Round 5 on PR #663. Round 5 approved. Both directors signed with four checked views. The consent remained pending and the T218 handoff worked. The combined fixture and nine-minute CI step passed.

- done — PR #663 squash-merged at dd614ee. Round 5 approved. Both directors signed with four checked views. The consent remained pending and the T218 handoff worked. The combined fixture and nine-minute CI step passed.
