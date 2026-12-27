# M4-T64 Define deployment owner activation and replacement of a seal certificate

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T64-certificate-activation-contract |
| Base | milestone/M4 |
| Depends on | T23, T25, T37 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Separate qualified certificate preparation from a recorded deployment owner decision and the per-envelope administrator authorization to seal.

## Scope

Documentation only. Proposed decision 0046 and docs/signing-activation.md, cross-links from docs/signing-certificates.md and docs/signing-cms.md. Reconcile decisions 0027, 0028, 0033 and 0039 through 0041. No operational commands that activate a certificate, migrations, runtime changes, actual certificates, secrets or new dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Choose a concrete offline deployment owner boundary, independent of workspace roles, with explicit confirmation of a previously qualified bundle and expected leaf pin. Describe the authenticated owner, trusted clock, deployment scope, exact company scope, monotonic version, public history, purpose and activation record for initial setup and replacement. Keep bundle and passphrase custody separate and outside Supabase. Never authorize from a prompt, an uploaded file, possession of a workspace role or a caller assertion.
- [ ] Specify how to serialize activation, retirement and revocation against in-flight signing, recover from partial installation, detect stale or substituted configuration, and recheck the active version on each private operation and publication. Retain previously issued public verification evidence. Distinguish suitability, authorization and offline trust. Reconcile any public certificate details with privacy and company isolation.
- [ ] Trace a synthetic setup and replacement, an unauthorized attempt, a crash and a rotation during multi-document issuance. Include expected receipts, failure states, invalidation and evidence for historical downloads. List implementation and CI tests needed before enabling access. Verify links and agreement with existing schema and certificate assumptions.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Set the owner authorization boundary before provisioning storage or signer access.

- in_progress — Define offline deployment-owner activation and replacement, separated from per-envelope approval. No real keys or operational changes.

- in_review — PR #483 at b9b4d7e. Hosted run 52139394930 passed. Independent review assigned. Independent offline owner authority, rollover fencing, key separation and historical verification. CMS receipt run 52139394935 passed on both architectures.

- changes_requested — Round 1 on PR #483. Issuer requalification, exclusive supervisor gate ownership and independent precommit evidence need explicit ordering.

- changes_requested — Fix 1 assigned at b9b4d7e. Verify owner decision before issuer work. Serialize gate ownership through durable checkpoint and admission through publication. Fail closed on lost acknowledgments and restores without independent evidence. Include adversarial qualification cases.

- in_review — PR #483 at 05ddde4. Hosted run 52144538536 passed. Independent review assigned. Round 2 covers exclusive gate ownership, preflight before issuer use and independent transition evidence. CMS receipt run 52144538426 passed.

- changes_requested — Round 2 on PR #483. Owner confirmation needs full material and report comparison. Private requalification requires a deployment-wide leaf key reservation before use.

- changes_requested — Fix 2 assigned at 05ddde4. Require independent comparison of every candidate commitment and serialize exact public-key reservation across companies through reconciliation. Cover same-leaf substitution and concurrent reuse.

- in_review — PR #483 at 83c99fa. Hosted run 52149247969 passed. Independent review assigned. Round 3 covers the exact candidate commitments and permanent deployment-wide leaf key binding. CMS receipt run 52149247947 passed on both architectures.

- in_review — APPROVE. Hosted run 52149247969 passed. Round 3 approved. Offline owner confirmation covers all commitments. Independent reservation and checkpoint fence key use and recovery. Activation remains disabled pending implementation and qualification.

- done — PR #483 squash-merged at 018fad6. Round 3 approved. Offline owner confirmation covers all commitments. Independent reservation and checkpoint fence key use and recovery. Activation remains disabled pending implementation and qualification.
