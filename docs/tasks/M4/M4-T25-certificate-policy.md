# M4-T25 Validate the selected seal key and public certificate chain

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T25-certificate-policy |
| Base | milestone/M4 |
| Depends on | T24 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Restrict eligible document seals to the documented key and certificate profile.

## Scope

Use packages/signing/native/, focused tests under scripts/signing/, the signing job in .github/workflows/verify.yml and docs/signing-certificates.md. Follow decision 0028, docs/signing-pdf.md and T18. Keep existing checks intact. Use disposable synthetic material only. No issuer endpoint, application configuration changes, network at runtime, uploads, live credentials or test artifacts. Use the private T24 input. No activation or application trust decisions.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify key and leaf match, private key consistency, RSA profile and strength, validity at the selected time, non-CA digital-signature usage and supported extension policy. Check any supplied chain for a single coherent bounded path, correct signatures, time and constraints. Refuse ambiguous, mismatched or unused material. No network or implicit system trust. Preserve the local self-signed profile.
- [ ] Derive the leaf SHA-256 fingerprint over its DER and report only bounded public data needed for future pinning. Distinguish suitability from trust, revocation and issuer authorization. Document CMS size qualification as a separate prerequisite for activation.
- [ ] Exercise valid self-signed and replacement cases and denials for weak or wrong keys, wrong usage, invalid times, invalid paths and substituted fingerprints in the hosted signing job. Use private descriptors and fixed diagnostics.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Validate identity and suitability before allowing selection.

- in_progress — Apply the T24 bundle inspection and validate key, leaf, chain and pinned fingerprint in the qualified native runtime. Document policy in a proposed decision 0041.

- in_review — PR #424 at 06f9559. Hosted run 52009831463 passed. Independent review assigned. Review eligibility, strict path, usage and pin checks. Rerun native signing and workspace checks.

- changes_requested — Round 1 on PR #424. Setup needs a matching but ineligible certificate fixture. Extension denials hit the count limit first.

- changes_requested — Fix 1 assigned at 06f9559. Add a setup publication denial with a structurally valid bundle and matching PEM, and test duplicate and unsupported extensions independently within the count limit.

- in_review — PR #424 at c552df5. Hosted run 52014588145 passed. Independent review assigned. Check offline setup denial and four-extension controls. Rerun native signing and workspace checks.

- in_review — APPROVE. Hosted run 52014588145 passed. Round 2 approved. Offline seal eligibility checks include the supplied path and exact leaf fingerprint. Trust and owner activation remain separate.

- done — PR #424 squash-merged at 0cd652f. Round 2 approved. Offline seal eligibility checks include the supplied path and exact leaf fingerprint. Trust and owner activation remain separate.
