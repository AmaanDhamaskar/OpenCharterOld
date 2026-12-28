# M4-T96 Bind a sealed signer’s exact reviewed field submission to a private opening

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T96-sealed-field-commitment |
| Base | milestone/M4 |
| Depends on | T17, T30, T77, T79 |
| Requirements | SIG-1, SIG-3, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Allow the signer and the designated assembler to verify the committed values locally without exposing a digest of guessable values to the service.

## Scope

Internal browser-only helpers and tests under packages/signing/src/sealed/, docs/signing-private-fields.md and proposed decision 0066. Use only platform Web Crypto, T17, T30 and existing dependencies. No public exports, cross-origin handoff, UI, storage or new encryption profile.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Specify and implement a versioned, domain-separated SHA-256 commitment over an unambiguous bounded encoding including a fresh secret T30 opening and the complete canonical T17 value set. Bind tenant, envelope, both review IDs, independently checked T79 commitment, exact assignment, approved assembler user, submission, opening and both resource identities. Resolve the exact reviewed plan independently. Guarantee one fresh random opening per new commitment and reuse only the exact stored records on recovery.
- [ ] Compose T30 protection for the signer-private draft and opening. Verify the pair against an independent receipt, exact context and plan before returning checked values. Keep the opening and signer secret browser-only. Return no partial output or unblinded value digest. Check lengths, byte ownership and mutation across awaits. Clear disposable sensitive buffers and document limits and the service’s restricted role.
- [ ] Exercise a full multi-document round trip with all five field kinds. Include independently derived fixed compatibility vectors for the commitment and both T30 profile 3 records using disposable synthetic inputs generated in the test. Cover wrong secrets, changed values, swapped records, stale scope, wrong opening, assignment or assembler, altered receipt, malformed input, changed caller memory and fixed failures.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Resolve the T30 compatibility follow-up and bind the signer’s private values before candidate review.

- in_progress — Bind the complete reviewed private field submission to a fresh T30 opening and verify both protected records in the browser.

- in_review — PR #508 at 0ddc761. Hosted run 52214695047 passed. Independent review assigned. Check fresh openings, exact T79 scope and independent vectors for the two T30 encrypted records.

- changes_requested — Round 1 on PR #508. Round 1 requested two-signer serial coverage and a different valid assignment.

- changes_requested — Fix 1 assigned at 0ddc761. Add a serial round trip and demonstrate refusal of reversed eligible routing and the other reviewed signer against unchanged evidence.

- in_review — PR #508 at 9fa9769. Hosted run 52219178886 passed. Independent review assigned. Recheck both serial signers and the unchanged receipt against a reversed valid order or a different reviewed assignment.

- in_review — APPROVE. Hosted run 52219178886 passed. Round 2 approved. Both signers verified their own submissions. Changing serial order or selecting the other valid assignment failed.

- done — PR #508 squash-merged at 2dc2f46. Round 2 approved. Both signers verified their own submissions. Changing serial order or selecting the other valid assignment failed.
