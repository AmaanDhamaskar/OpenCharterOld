# M4-T288 Prepare the signed pending grant as an exact native Equity proposal candidate

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T288-signing-equity-candidate |
| Base | milestone/M4 |
| Depends on | T89, T236, T237, T273, T274, T276, T279, T284 |
| Requirements | SIG-4, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Make one pending grant eligible for separate human submission using the original OCF bytes, the exact verified signed instrument and the original corporate consent. Follow ADR 0060 and docs/signing-grants-handoff.md.

## Scope

Private server-only modules and synthetic tests in apps/web/lib/equity/ and docs/signing-grants-handoff.md. Exercise the existing M2 submission adapter only in isolated tests. No production dispatch, new schema, changes to the submission protocol, package exports, browser or guest input, database, approval, Vault or ledger writes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Rebuild the T273 source using the current authoritative bound ledger and eligible pinned versions. Compare exact native source bytes, digest, revision, logical grant and OCF identities against the frozen pending origin and the independently authenticated completion. Require the same exact review, send decision, current party authority, verified T279 instrument, T284 commitment, completion checkpoint, issuance and protected final version. Keep posted awards, sealed and incomplete attempts out. Check the exact active identity reservation and candidate submission UUID independently.
- [ ] Verify the authorized nonprivileged Equity Vault deposit links the final signed instrument to this completion, file digest and slot. Keep the pre-sign source as provenance only. Construct a detached, validated native proposal candidate for one current authorized proposer with final instrument first and original separate consent second. Use existing OCF validation, evidence reconciliation and preview. Never approve, post, or accept an eligibility flag from the caller.
- [ ] Use real T273 option and direct RSA fixtures with synthetic independently resolved signing, reservation and Vault records. Exercise submitEquityProposal on the exact candidate with isolated session and transport doubles, verify the command bytes and both evidence links. Cover wrong party or tenant, changed source, pending revision, retired or conflicting reservation, posted award, sealed mode, grant drift, crossed reviews, wrong or unsigned deposit, consent swap and changed amounts. Document required production checks and the later atomic database guard.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Prepare a reviewable proposal candidate under ADR 0060. Keep submission and posting separate and disabled until their transactional guards are qualified.

- in_progress — Prepare the authorized pending candidate from the exact T273 source and final signed Vault version. Exercise the M2 submission adapter only with isolated doubles.

- in_review — PR #687 at c7ec8e0. Hosted run 53299262127 passed. Independent review assigned. Check exact native source and provenance, current party authority, submission identity and evidence order.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #687. Use T236 and M2 bounds on retained issuer and party IDs. Reproduce an imported issuer longer than 256 code units through the isolated adapter.

- changes_requested — Fix 1 assigned at c7ec8e0. Preserve the T236 identity domain for retained identifiers and verify a long imported issuer through the isolated submission adapter.

- in_review — PR #687 at 39e75a7. Hosted run 53307249218 passed. Independent review assigned. Verify retained OCF identity bounds through the candidate and isolated submission path.

- in_review — APPROVE. Round 2 on PR #687. Round 2 approved. Exact T273 native proposal candidate, signed Vault instrument and original consent, including retained imported issuer IDs. Submission through isolated doubles only.

- done — PR #687 squash-merged at f7e38b2. Round 2 approved. Exact T273 native proposal candidate, signed Vault instrument and original consent, including retained imported issuer IDs. Submission through isolated doubles only.
