# M4-T265 Prove sealed PDF isolation across two browser contexts and private storage

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T265-signing-sealed-confidentiality |
| Base | milestone/M4 |
| Depends on | T08, T20, T30, T65, T69, T71, T92, T96, T97, T241 |
| Requirements | SIG-4, SIG-5, SIG-7 |
| Security-sensitive | yes |

## Goal

Demonstrate the M4 sealed confidentiality exit assertion against the actual permitted storage records using only synthetic content and isolated browsers.

## Scope

Test fixtures only under packages/signing/src/, scripts/db/ and apps/web/e2e/, and docs/signing-sealed-confidentiality.md. Use existing browser and network-free PostgreSQL harnesses. No production activation, new dependencies, changes to security controls, actual users or content in logs, captures or uploads.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use a synthetic marked PDF and an independently generated high-entropy passphrase in isolated initiating and receiving browser contexts. Use the real T08, T20 and T69 path, persist the exact opaque frames and authorized references under T71 in an isolated fixture and authenticate that exact stored version at the receiver. Keep passphrase and browser secrets out of service requests, storage, logs and artifacts. Verify the correct authorized opening, wrong passphrase refusal, and mismatched context and slot rejection.
- [ ] Use an independently initialized synthetic deployment master key as a positive control on standard records. Inventory the sealed upload and persisted data available to the service, including the database, artifacts, key references, logs and metadata. Verify no marker, plaintext copy, recoverable envelope key or service unwrap route. Prove zero sealed entries reach Vault content, extraction, search, embeddings or Agent history. Distinguish direct evidence from unimplemented paths and document the limits of the demonstration.
- [ ] Test default-off and fail-closed behavior at the boundaries present. Document this as a confidentiality test distinct from final candidate approval, sealing, publication, browser trust and release qualification. Avoid test identifiers or fixture contents derived from real records. No reset, drop or truncate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Exercise the fourth exit assertion independently of the standard issuer.

- in_progress — Run the sealed confidentiality assertion across two isolated browsers and actual private storage with an independent synthetic master key.

- in_review — PR #657 at d54c988. Hosted run 53002905766 passed. Independent review assigned. Check the two-browser isolation assertion and the standard master-key control in run 53002905915.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #657. The test needs independent receipt identities, complete request accounting and a database baseline across tenants.

- changes_requested — Fix 1 assigned at d54c988. Verify each expected frame once, check all loopback requests and compare all permitted rows against a baseline with a valid standard wrap.

- in_review — PR #657 at 1b586ec. Hosted run 53121080602 passed. Independent review assigned. Verify both authorized versions, complete HTTP accounting and database inventory in run 53121080696.

- in_review — APPROVE. Round 2 on PR #657. Round 2 approved. Two Chromium contexts, exact original and rendition, complete broker traffic and database inventory, standard master-key control. Isolated confidentiality rerun 53121080696 passed. Deployment remains disabled.

- done — PR #657 squash-merged at 955db02. Round 2 approved. Two Chromium contexts, exact original and rendition, complete broker traffic and database inventory, standard master-key control. Isolated confidentiality rerun 53121080696 passed. Deployment remains disabled.
