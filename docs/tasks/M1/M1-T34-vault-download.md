# M1-T34 Authenticated original version download handler

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T34-vault-download |
| Base | milestone/M1 |
| Depends on | T02, T06, T07, T31 |
| Requirements | REC-3, REC-4, ROLE-3, ROLE-4, ROLE-5, ADM-2 |
| Security-sensitive | yes |

## Goal

Provide a worker handler for audited retrieval and authentication of an exact immutable original. T09 registers the handler.

## Scope

apps/worker/src/documents/download*.ts plus private receipt and envelope schemas, worker workspace dependency on @opencharter/signing, generated lockfile and docs/vault-download.md. No bootstrap, upload, database or web changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use defineVaultHandler, T31 and the T06 audited download procedure. The strict payload contains only documentId and versionId. Derive company and actor from T07, bind the returned receipt to the requested tenant and resources and validate all fields. Never accept a user-supplied envelope, identity or purpose.
- [ ] Use the configured M0 wrapper and shared signing helpers for the original purpose. Verify authentication, length and SHA-256 before releasing bytes. Clear temporary company key buffers. Map unavailable, denied, malformed and corrupt cases to safe responses. Return only verified original bytes on success. Cover historical retrieval, cancellation, substitutions, revoked authority and tampering with synthetic fixtures.
- [ ] Expose a reusable worker receipt schema for T09. Document the interface and credential requirements. Do not wire a reachable route before integration.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T06, T07, T31.

- in_progress — Executor assigned audited download, signing dependency and reusable receipt schema. Also correct the T09 schema attribution in docs/vault-rpc.md line 47.

- in_review — PR #43 at 9146679. Fresh independent review of version binding, audited receipt and authenticated decryption assigned.

- in_review — APPROVE. Hosted run 49063493681 passed. The reviewer passed 559 unit tests and verified exact version binding, authentication and digest checks. T40 tracks the existing wrapper buffer.

- done — PR #43 squash-merged. T09 registers the handler. T40 covers provisional key cleanup.
