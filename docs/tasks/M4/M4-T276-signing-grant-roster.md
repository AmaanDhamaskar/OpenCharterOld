# M4-T276 Check live grant authority and protected deliveries against the verified review

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T276-signing-grant-roster |
| Base | milestone/M4 |
| Depends on | T15, T79, T89, T117, T236, T237, T275 |
| Requirements | SIG-1, SIG-4, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Verify every live authorized signatory and mailbox for both standard Equity grant review profiles, including the exact execution requirements and reviewed delivery copies.

## Scope

Private grant roster and review projection modules and tests in packages/signing/src/ and docs/signing-grant-contacts.md. Reuse T237 and the T117 private opening pattern. No public API, migration, Equity mutation, credential issue or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a verified v2 T237 review and independently sourced fresh tenant records. Match the full party and execution requirement set, assignments, principal, exact original instrument, company and source versions. Check self identity, current organization, person and scoped appointment or delegation as appropriate with exact full versions, validity as of a trusted live time and current eligible evidence. Reject stale or surplus rows, including a replacement with the same address.
- [ ] Open exactly the current T275 authoritative contacts and the reviewed T15 delivery copies under their independent contexts. Enforce exact spelling and reject case-insensitive duplicate mailboxes across assignments. Confirm the posted packet recipient against the independently selected holder contact. Return a fixed private result only. Preserve v1 review behavior and document the required locked reads, audit, cutoff and trusted identity inputs.
- [ ] Exercise both profiles through actual T237 verification, individual, organization, issuer and multiple representative cases. Cover swapped copies, changed evidence, wrong authority scope, expired or withdrawn appointment after cutoff, duplicate addresses, packet disagreement, contact replacement, crossed evidence, direct sealed or unlinked use, mutation and failure privacy.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reconcile authoritative grant signers and delivery copies at each live use.

- in_progress — Check the live grant roster, appointments, independent mailbox bindings and protected delivery copies against each v2 review.

- in_review — PR #668 at 4b89285. Hosted run 53168119848 passed. Independent review assigned. Review both v2 profiles, roster and evidence matching, protected addresses and preserved v1 controls.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #668. The posted holder needs exact T274 authority and contact comparisons. Representatives need independent current organization checks.

- changes_requested — Fix 1 assigned at 4b89285. Check the full selected holder and each representative’s live organization. Test replacements with unchanged names and mailboxes and retired organizations.

- in_review — PR #668 at 25715fa. Hosted run 53174003047 passed. Independent review assigned. Check T274 authority and contact versions and live organization records before mailbox opening.

- in_review — APPROVE. Round 2 on PR #668. Round 2 approved. Verified exact T274 holder, current organization and protected mailbox bindings. Locked service reads and audit remain separate.

- done — PR #668 squash-merged at e3b003c. Round 2 approved. Verified exact T274 holder, current organization and protected mailbox bindings. Locked service reads and audit remain separate.
