# M4-T284 Bind the grant origin and checked instrument to the sealing manifest

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T284-signing-grant-manifest |
| Base | milestone/M4 |
| Depends on | T89, T237, T251, T258, T273, T274, T276, T278, T279, T283 |
| Requirements | SIG-1, SIG-4, SIG-6, SIG-7, SIG-8 |
| Security-sensitive | yes |

## Goal

Provide a versioned sealing manifest for the complete standard grant set, with a separate identity for posted packets and pending origins.

## Scope

Private manifest and test modules under packages/signing/src/pdf/ and directly related private grant helpers, docs/signing-standard-manifest.md and docs/signing-grants-handoff.md. Reuse T251 checks. No effect, SQL, new grant, key use, activation, publication, public API or change to v1 manifest bytes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Match the live T283 set and immutable authorized attempt with a fresh independent check of the v2 review, T278 journal and T279 instrument binding from authenticated private inputs. Bind the complete T237 origin, exact holder, instrument and consent sources, frozen revision, review, recipient proofs, send authority and ordered protected candidate measurements. Include the original source-byte commitment for pending grants. Preserve privacy, size limits and domain separation.
- [ ] Retain all applicable T251 authority, deadline, configuration, certificate, nonce and candidate checks. Require independent recomputation and reject a copied or inactive lease, replaced contact or party, changed assignment, source, field, receipt or journal, wrong leaf or missing slot. Preserve the independent T258 and separate human sealing decision gates.
- [ ] Exercise real T283 leases for both profiles with an independently assembled expected manifest, mutation and crossed-profile tests. Prove v1 stability and rejection of mixed v1/v2 inputs. Document the encoding and independent downstream Vault and Equity obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Bind both grant profiles to the ordered instrument set before any sealing decision.

- in_progress — Verify the v2 grant origin, signed instrument and exact T283 set inside the private lease. Retain the existing T251 v1 manifest contract.

- in_review — PR #675 at ec143bd. Hosted run 53214837136 passed. Independent review assigned. Check posted and pending origins, exact authorized party and signed instrument binding and ordered candidates inside the live grant lease.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #675. Current grant authority and maximum-size identities require changes.

- changes_requested — Fix 1 assigned at ec143bd. Recheck independent live T276 parties inside the T283 lease. Keep v2 bounded at maximum multibyte lengths. Test same-address replacement and the largest valid origins.

- in_review — PR #675 at 68dd9a4. Hosted run 53221512145 passed. Independent review assigned. Round 2 covers T276 current roster and maximum-length grant identity encoding.

- in_review — APPROVE. Round 2 on PR #675. Round 2 approved. Independent v2 origin commitments for both profiles, current T276 parties and maximum multibyte identities. Requires T285 custody and separate authority.

- done — PR #675 squash-merged at b095646. Round 2 approved. Independent v2 origin commitments for both profiles, current T276 parties and maximum multibyte identities. Requires T285 custody and separate authority.
