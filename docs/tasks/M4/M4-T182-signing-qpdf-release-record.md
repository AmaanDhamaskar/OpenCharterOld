# M4-T182 Classify intermittent official qpdf metadata failures

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T182-signing-qpdf-release-record |
| Base | milestone/M4 |
| Depends on | T100, T138, T170 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

The x86-64 Inspector needed same-head retries for the official release record in [run 52477221954](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52477221954) and [run 52483372200](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52483372200). Keep the release identity check mandatory and distinguish temporary interruptions from a rejected record.

## Scope

Only scripts/signing/pdf_qpdf_native_qualification.py, scripts/signing/pdf_qpdf_native_tests.py, directly related synthetic controls under scripts/signing/pdf_qpdf_native_* and docs/signing-inspector-release.md. Keep both native architectures and existing job limits. No permissions, workflow, sandbox, production or package changes. No extra endpoints, credentials, tokens or caches.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Replace the final-header-only input with a bounded observation of the complete header sequence at the curl output boundary. For any HTTP response accept only a single complete HTTP/1.1 final header block with consistent status and unambiguous framing. Refuse interim blocks, other versions, extra or partial blocks and malformed fields before success or retry. Retain the narrow no-response transport cases and all existing limits. Prove first-attempt denial of the round 3 examples with offline boundary fixtures, plus valid success and service retry controls.

- [ ] Apply the T100 approach to the single fixed official release metadata request. Allow bounded backoff and at most two retries for identified transient transport or service errors. Respect server retry windows and stop when unavailable within a shared monotonic deadline. Keep explicit aggregate byte, time and output limits and the single-response size cap. Preserve verified TLS, approved URL, no redirect or proxy, pinned architecture and every identity, length and digest check.
- [ ] Use fixed, data-free failure categories. Reject permanent, unknown, malformed, oversized, local, TLS and integrity failures without further retries. Discard partial results. Never fall back to another source or retry verification of a downloaded record. Cover successful retry, deadline and size exhaustion, server limits, cancellation, permanent failures, invalid metadata and late integrity failure with offline deterministic tests.
- [ ] Confirm native qualification, T75 and T82 on x86-64 and arm64. Record actual time and size bounds, test evidence and unchanged release gates. Keep staging disabled.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Address repeated upstream lookup failures without relaxing the official release checks.

- in_progress — Bound and classify metadata retries before T171 shares the qualification wrapper.

- in_review — PR #569 at 194ef85. Hosted run 52490083788 passed. Independent review assigned. Review fixed-source metadata controls and bounded retries. Inspector 52490084365 and CMS 52490083762 passed.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #569. Constrain transport retries and validate lengths on every status.

- changes_requested — Fix 1 assigned at 194ef85. Use HTTP/1.1 for the official TLS lookup, check supplied message lengths before retry decisions and add offline tests.

- in_review — PR #569 at 472e43e. Hosted run 52496487430 passed. Independent review assigned. Round 2 covers transport selection and length validation. Inspector 52496487329 and CMS 52496487311 passed.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #569. Reject conflicting HTTP framing before success or retry.

- changes_requested — Fix 2 assigned at 472e43e. Validate framing consistently on all statuses and verify terminal refusal with synthetic offline tests.

- in_review — PR #569 at c8aa5ea. Hosted run 52502763556 passed. Independent review assigned. Round 3 checks framing on success and failure. Inspector 52502763422 and CMS 52502763444 passed.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #569. Final curl metadata cannot establish the response version or the full header sequence.

- changes_requested — Rewrite assigned at c8aa5ea after two fixes. Require a single bounded HTTP/1.1 header block on PR #569. I checked the implementation and confirmed that the final header summary discards information needed for the promised decision. The input contract must change. The rewritten task keeps every existing check, PR and review record and will need fresh approval before merge.

- in_review — PR #569 at b1ffaf6. Hosted run 52509882566 passed. Independent review assigned. Rewrite review covers the complete curl response sequence. Inspector 52509882575 and CMS 52509882579 passed.

- in_review — APPROVE. Round 4 on PR #569. Rewrite approved in round 4. Single HTTP/1.1 response required, bounded official metadata retries, existing asset checks preserved.

- done — PR #569 squash-merged at 557c02b. Rewrite approved in round 4. Single HTTP/1.1 response required, bounded official metadata retries, existing asset checks preserved.
