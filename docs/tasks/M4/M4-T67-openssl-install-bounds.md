# M4-T67 Bound the OpenSSL release and checksum downloads

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T67-openssl-install-bounds |
| Base | milestone/M4 |
| Depends on | T18, T57 |
| Requirements | SIG-6 |
| Security-sensitive | yes |

## Goal

Apply the same transfer size protection to the issuer runtime that the T57 review requires for the verifier.

## Scope

Only scripts/signing/build-openssl.sh, scripts/signing/test-openssl.sh and focused synthetic test helpers called there, docs/signing-runtime.md. Keep the current release, official sidecar check, pinned digest, fixed arguments, protected temporary workspace, licence checks and publication contract. No changes to signing APIs, certificate operations, unrelated workflow steps or deployed settings.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Apply separate documented byte and duration limits to the checksum and source archive before processing either. Enforce them even if the server omits the response length. Bound the local archive copy as well. Fail closed on unsupported prerequisites, never extract or publish after failure, and suppress unsafe diagnostics.
- [ ] Add synthetic tests for size enforcement with an unknown length, oversized local input and fixed failure behavior. Verify temporary cleanup, correct refusal before extraction and preservation of an existing prefix. Reuse the pinned runtime qualification in the signing job to exercise a real install.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — The T57 review prompted a check of T18. The installer currently caps time only.

- in_progress — Bound the release archive, checksum and local copy before extraction. Exercise the real pinned installation in CI.

- in_review — PR #474 at f067d9c. Hosted run 52114943825 passed. Independent review assigned. Independently verify the real installer and the fixed failure controls for bounded downloads and local copies.

- in_review — APPROVE. Hosted run 52114943825 passed. Round 1 approved. Fixed limits cover streamed and local inputs. T68 will clarify prerequisites for failure controls on both architectures.

- done — PR #474 squash-merged at 39f2de5. Round 1 approved. Fixed limits cover streamed and local inputs. T68 will clarify prerequisites for failure controls on both architectures.
