# M4-T27 Verify a consent review against current director appointments

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T27-director-roster |
| Base | milestone/M4 |
| Depends on | T16, T26 |
| Requirements | SIG-1, SIG-2, SIG-8, GOV-3, REC-1, REC-10 |
| Security-sensitive | yes |

## Goal

Give the private signing service an exact comparison between an approved director roster, live company records and proposed signer assignments.

## Scope

Internal packages/signing/src/director-roster.ts and focused tests plus docs/signing-roster.md. Consume the approved grants and authenticated contact contracts and company-record projections. No package exports, database writes, dispatch or closure.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate closed projections of one pending company approval revision, current authority snapshots and exact immutable signing review. For the M4 consent profile require the two distinct required directors. Compare exact tenant, subject and revision, required appointments with version, person, contact record and revision, assignment and mailbox. Bind the exact approved document versions. Support serial and parallel routing.
- [ ] Require current director terms on a trusted civil date using the inclusive appointment convention. Reject duplicate, stale, omitted, extra, swapped and cross-tenant data, including a replacement contact with the original email, an officer in place of a director and a changed source. Keep private data out of returned evidence and failures.
- [ ] Document the need to load these facts under lock, commit sensitive access audits, separately authorize delivery and signatures, and recheck before each effect. Include a two-director fixture and negative controls. Do not infer corporate or mailbox authority from a draft.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check the same authority snapshot across review, signing and completion.

- in_progress — Match the exact two directors, appointments, contact revisions and authorized document versions to the pending approval and immutable signing assignments.

- in_review — PR #442 at fe1dc1c. Hosted run 52049100711 passed. Independent review assigned. Check current appointments, distinct contacts, exact document versions and recipient assignments in serial and parallel reviews.

- in_review — APPROVE. Hosted run 52049100711 passed. Round 1 approved. Consent roster checks bind both current appointments and authenticated contacts to the reviewed documents and assignments.

- done — PR #442 squash-merged at 2ea221e. Round 1 approved. Consent roster checks bind both current appointments and authenticated contacts to the reviewed documents and assignments.
