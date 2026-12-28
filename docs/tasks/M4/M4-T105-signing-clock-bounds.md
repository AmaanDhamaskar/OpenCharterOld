# M4-T105 Check clock uncertainty and strict authorization windows

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T105-signing-clock-bounds |
| Base | milestone/M4 |
| Depends on | T25, T37, T64 |
| Requirements | SIG-6, SIG-7 |
| Security-sensitive | yes |

## Goal

Give issuer and control operations an exact and consistent way to evaluate qualified time readings and certificate validity.

## Scope

Only internal pure TypeScript clock checks and tests under packages/signing/src/activation/ and docs/signing-clocks.md. Follow T64, T25 and T37. Do not acquire external time or read configuration here. No clock service, deployment changes, keys, authority, exports or new dependencies.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Admit bounded signed whole UTC seconds for certificate validity starts supported by T25. Document the actual supported calendar range and derivation. Keep the current clock readings and owner decision times within their existing nonnegative limits. Preserve strict expiry, issuer comparison and complete-chain checks.
- [ ] Cover a valid chain with a member starting one second before the Unix epoch, the supported lower bound and a value outside it. Retain strict denial of expired windows and invalid types. Use synthetic inputs and the same fixed failure.
- [ ] Specify a bounded validated sample from the trusted clock adapter, an independently configured qualification policy and the interval for the current reading. Include uncertainty and elapsed-time evidence. Preserve UTC and monotonic precision, reject stale or inconsistent evidence, backward jumps, mismatched clock sources, invalid intervals and unbounded conversions. Distinguish readings made sequentially from readings expected to overlap. Document how the adapter accounts for elapsed time, drift, suspension and reference freshness.
- [ ] Require entire uncertainty intervals within the applicable decision window and every required certificate validity window. Honor inclusive starts and exclusive expiry. Check comparability of the service and issuer before private use. Keep authoritative primary timestamps, recorded decision times and CMS times distinct. Make no claim of external timestamp trust.
- [ ] Test both boundaries down to the supported precision, drift widening, elapsed qualification expiry, clock jumps and suspension, interleaved observations, invalid units, stale comparison, chain member expiry, large values, invalid input and fixed denials. Document how to obtain and recheck the actual deployment evidence before enabling use.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Evaluate bounded time evidence independently of the approval and the key.

- in_progress — Bound the trusted clock interval, drift and freshness before checking owner and certificate validity windows.

- in_review — PR #509 at 8dc5b29. Hosted run 52219959457 passed. Independent review assigned. Check uncertainty, drift units, interval comparisons and strict validity at both ends of the exchange.

- changes_requested — Round 1 on PR #509. Round 1 requires conservative elapsed bounds for slow clocks, measurement uncertainty and fixed preflight denials.

- changes_requested — Fix 1 assigned at 8dc5b29. Fix the rate conversion and measurement bounds across all clock comparisons. Contain input probing errors. Test strict expiry and exact denial.

- in_review — PR #509 at c44d01f. Hosted run 52224458020 passed. Independent review assigned. Recheck fast and slow clock conversion, reference age, measurement uncertainty and preflight denial.

- changes_requested — Round 2 on PR #509. Round 2 found inconsistent clock readings can appear to overlap when projected to an uncertain shared comparison instant.

- changes_requested — Fix 2 assigned at c44d01f. Check the capture-to-capture bounds independently of the final comparison bracket. Retain conservative expiry checks and add regression tests.

- in_review — PR #509 at 48444d6. Hosted run 52228588375 passed. Independent review assigned. Recheck sequential capture agreement independently of uncertainty at the comparison instant.

- changes_requested — Round 3 on PR #509. T25 can admit an otherwise valid chain with a pre-1970 start. Align T105 with the native validity policy.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I checked PR #509 at 48444d6 against T25. The certificate schema shares the Unix epoch floor of current clock observations, while the native checks compare certificate bounds directly. Retain the verified clock work and reassign this PR for the separate validity range and regression tests.

- in_review — PR #509 at 84cba69. Hosted run 52233592649 passed. Independent review assigned. Review the revised certificate validity range against T25 and the unchanged bounds on authorization times.

- in_review — APPROVE. Hosted run 52233592649 passed. Round 4 approved. Certificate start bounds track T25 including pre-epoch dates. Clock readings and owner decisions remain nonnegative. Workspace rerun 161533524485, dual-architecture signing, PDFBox and CMS passed.

- done — PR #509 squash-merged at afbaaea. Round 4 approved. Certificate start bounds track T25 including pre-epoch dates. Clock readings and owner decisions remain nonnegative. Workspace rerun 161533524485, dual-architecture signing, PDFBox and CMS passed.
