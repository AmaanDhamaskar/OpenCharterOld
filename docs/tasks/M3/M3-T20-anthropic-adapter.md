# M3-T20 Implement Anthropic chat over guarded transport

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T20-anthropic-adapter |
| Base | milestone/M3 |
| Depends on | T01, T05, T11, T53, T54 |
| Requirements | AG-1, AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Connect the configured Anthropic Messages endpoint through the same bounded model contract.

## Scope

Internal packages/agent/src/models/anthropic modules, mocked tests and docs/agent-anthropic.md. No public API, manifest or live calls.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Bound the entire final normalized wire schema to 16 union nodes per request. Include unions synthesized from mixed literals or type arrays and unions nested within arrays, objects and branches. Count actual schema nodes independently of property names. Retain local output validation.
- [ ] Test 16 accepted and 17 denied with no network access on denial. Exercise nested and generated unions, document the supported limit and preserve the previous schema value and depth regressions.
- [ ] Verify current official API and chat interface. Preserve the trusted system channel and labelled data, validate a single structured answer and provider usage including cached tokens. Cap generation and reject unexpected tools, incomplete stops and unknown content. Enforce exact provider origin, credentials, no external tracing or retries and cancellation.
- [ ] Test mocked request shape, invalid configuration, output injection, version and usage errors, malformed content, timeouts and sanitization. Document the supported Anthropic settings.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Isolate provider-specific protocol validation.

- todo — Also depends on M3-T53. T09 needs exact usage evidence. Default JSON number conversion can discard a fractional part before schema validation.

- todo — Also depends on M3-T54. T06 configures run limits. T09 requires independent worst-case billing evidence for a single provider attempt.

- in_progress — Use T05 prepared turns, T11 and T53 transport, T52 private invocation and T54 evidence. Prepare one attempt and expose its verified usage separately from the strict result as in T19. Keep model instances private.

- in_review — PR #266 at 3a4ed54. Hosted run 49684045317 passed. Independent review assigned. Review explicit Anthropic version, isolated message roles, exact cached usage and guarded single invocation.

- changes_requested — Round 1 on PR #266. Unsupported nested Zod schemas reach the provider.

- changes_requested — Fix 1 assigned at 3a4ed54. Enforce a supported schema subset before dispatch, retain original validation and add mocked regressions for tuples and unknown nodes.

- in_review — PR #266 at ea681bb. Hosted run 49687886512 passed. Independent review assigned. Round 2 verifies the supported schema subset before DNS and retained local validation.

- changes_requested — Round 2 on PR #266. Unsupported keyword values and impossible nesting depths reach dispatch.

- changes_requested — Fix 2 assigned at ea681bb. Check keyword values and type compatibility, reject schemas beyond decoder limits and test boundary values without provider calls.

- changes_requested — Executor resumed on PR #266 at f2cbe21 after the workspace interruption. Verify hosted checks before independent review.

- in_review — PR #266 at f2cbe21. Hosted run 49691228356 passed. Independent review assigned. Round 3 checks keyword values and depth before dispatch. PR metadata uses an earlier base. Verified b740059 descends from it with no adapter overlap.

- changes_requested — Round 3 on PR #266. The schema normalizer has no request-wide union cap.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I checked f2cbe21. Nested and sibling unions have no shared counter, including unions generated from mixed literals. Queue a request-wide bound on PR #266. Direct access to provider docs was unavailable, so enforce 16 as a conservative adapter limit pending deployment verification.

- changes_requested — Revised task assigned on PR #266 at f2cbe21. Enforce a total of at most 16 unions in the normalized request and test both sides of the limit.

- in_review — PR #266 at 3dc70cc. Hosted run 49695760472 passed. Independent review assigned. Round 4 on the revised task checks the total normalized union limit and previous schema regressions.

- in_review — APPROVE. Hosted run 49695760472 passed. Round 4 approved. Checks all normalized schema unions before dispatch, strict replies and guarded usage. Verify the configured Anthropic route at deployment.

- done — PR #266 squash-merged at 5105ed8. Round 4 approved. Checks all normalized schema unions before dispatch, strict replies and guarded usage. Verify the configured Anthropic route at deployment.
