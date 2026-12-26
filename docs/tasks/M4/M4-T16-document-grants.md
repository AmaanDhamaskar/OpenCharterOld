# M4-T16 Require exact document grants for each recipient

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T16-document-grants |
| Base | milestone/M4 |
| Depends on | T01, T02, T14 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Validate which documents each recipient may receive in an immutable signing review. Separate content access and download rights from assignment of signature fields.

## Scope

Internal browser-compatible packages/signing/src/document-grants.ts, focused tests and docs/signing-grants.md. Consume the T14 and T02 checks. No package exports, SQL, PDF parsing, key handling, credential issue or release. Treat the result only as a review input, never as proof of current authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Strictly validate a bounded, explicit, unique set of recipient and document grants for an exact valid plan. Require a grant for every assigned field, a nonempty set for each recipient and a reviewed destination for each document. Handle preview and download restrictions. Accept narrower standard scopes including parallel and serial signing. No guest access to privileged sources. Document the separate live verification of source permissions.
- [ ] Require identical full document visibility for every participating recipient in the initial shared-key sealed profile. Reject disjoint access and restrictions incompatible with a browser retaining decrypted files, including viewer-only secure send. Require independent administrator and source checks before upload and release. Keep all contact and unrelated evidence out of the plan.
- [ ] Test two signers with fields on different documents and matching full grants, unauthorized cross-assignments, missing and extra grants, duplicate or stale references, unknown input, case canonicalization, secure send, sealed denials and standard acceptance. Return safe failures without submitted data and keep input unchanged.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check exact recipients and documents before sharing.

- in_progress — Validate explicit document grants independently of field assignments. Reject incompatible sealed access before upload.

- in_review — PR #412 at ead20ad. Hosted run 51977548721 passed. Independent review assigned. Check matching assignments, source versions and explicit grants for both standard and sealed plans.

- in_review — APPROVE. Hosted run 51977548721 passed. Round 1 approved. Enforce explicit signer and viewer document scopes. Recheck grants and eligibility at each live operation.

- done — PR #412 squash-merged at ea4ec50. Round 1 approved. Enforce explicit signer and viewer document scopes. Recheck grants and eligibility at each live operation.
