# M3-T21 Implement Google chat over guarded transport

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T21-google-adapter |
| Base | milestone/M3 |
| Depends on | T01, T05, T11, T53, T54 |
| Requirements | AG-1, AG-7, INT-7 |
| Security-sensitive | yes |

## Goal

Connect configured Google generative chat through the same bounded model contract.

## Scope

Internal packages/agent/src/models/google modules, mocked tests and docs/agent-google.md. No public API, manifest or live calls.

Also includes packages/agent/src/models/transport/json.ts and its tests only for exact wire validation of Google candidates[].tokenCount. Retain unrelated decimal values, including model answers. Use the trusted route in packages/agent/src/models/transport/index.ts and pass it to the private decoder as needed. Keep public APIs unchanged.

## May touch

Only the paths above, their tests and directly related documentation.

## Must not touch

Unrelated modules, applied migrations, other tasks, reviews and the build ledger.

## Acceptance criteria

- [ ] Account for reported counts first and require sufficient remainder for all uncounted candidates with generated output in any order. Validate nonempty thought output independently of visible output. Preserve prompt-only blocks and full reservation on contradictions. Test both candidate orders, missing and contradictory counts, mixed parts and correct usage through mocked settlement.
- [ ] Use trusted Google route context for candidates[].tokenCount checks. Prove that Google still rejects malformed count literals while the compatible provider accepts unrelated decimal metadata. Preserve the shared top-level usage checks.
- [ ] Check current official API and LangChain chat conventions. Preserve trusted instructions, labelled untrusted parts and bounded structured answers. Use the appropriate credential header and no key-bearing URL. Validate model path segments, completion, safety state, thoughts and usage. Reject unrequested tools, blocked outputs, ambiguous candidates or missing billing data. No implicit network calls or retries.
- [ ] Mock successful and hostile responses and verify request shape, origin binding, redaction, cancellation and provider model overrides. Document supported Google settings.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Check success and denial paths. Run isolated `pnpm test:db` for database changes and `pnpm test:e2e` for browser changes.
- [ ] Document behavior, configuration and dependency licences. Use mocked providers only. No real data, live models or credential output.

## Notes for the executor

See the [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md), [design guide](../../DESIGN.md) and [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md). Keep the change small and flag additional work for separate tasks.

## Log

- todo — Cover Google without sharing credentials across providers.

- todo — Also depends on M3-T53. T09 needs exact usage evidence. Default JSON number conversion can discard a fractional part before schema validation.

- todo — Also depends on M3-T54. T06 configures run limits. T09 requires independent worst-case billing evidence for a single provider attempt.

- in_progress — Use prepared turns, guarded transport, exact usage decoding, private invocation and verified ceilings. Preserve billing evidence independently of response validation. Deny unsupported schema shapes before dispatch.

- in_review — PR #267 at 9de817a. Hosted run 49688400505 passed. Independent review assigned. Verify Google safety states, exact cached and hidden usage, supported schemas and one-shot billing.

- changes_requested — Round 1 on PR #267. Contradictory candidate counts permit undercharging. Schema values and depth need checks.

- changes_requested — Fix 1 assigned at 9de817a. Classify contradictory usage independently of answer acceptance. Enforce schema value and depth limits before dispatch and add mocked settlement and boundary regressions.

- changes_requested — Executor resumed on PR #267 at 7ffa011 after the workspace interruption. Verify hosted checks before independent review.

- in_review — PR #267 at 7ffa011. Hosted run 49691637121 passed. Independent review assigned. Round 2 checks candidate count consistency, invalid settlement, schema values and depth.

- changes_requested — Round 2 on PR #267. Candidate token counts may round before validation. Nonempty output can be reported with zero generated tokens.

- changes_requested — Fix 2 assigned at 7ffa011. Validate candidate counts before numeric conversion and deny contradictory zero-output billing while preserving prompt-only blocks.

- in_review — PR #267 at 7598a89. Hosted run 49695180407 passed. Independent review assigned. Round 3 verifies wire token syntax, settlement on unbilled output and prompt-only safety blocks.

- changes_requested — Round 3 on PR #267. Partial counts, mixed visible and thought output and cross-provider metadata require corrections.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I verified at 7598a89 that the fallback uses the entire candidate total, thought checks depend on visible usage and the scanner has no provider context. Queue revised accounting on PR #267. Scope also permits packages/agent/src/models/transport/index.ts and a private optional decoder parameter to identify the route. No public API changes.

- changes_requested — Revised task assigned on PR #267 at 7598a89. Reconcile partial and thought counts independently and apply Google-specific checks only on the configured Google route.

- in_review — PR #267 at 87f9970. Hosted run 49698306206 passed. Independent review assigned. Round 4 checks the revised partial count and thought accounting rules and provider isolation.

- in_review — APPROVE. Hosted run 49698306206 passed. Round 4 approved. Independent verification covered Google thought and candidate accounting, contradictory usage and strict schemas. Direct upstream reference access unavailable. Recheck against deployed provider before live use.

- done — PR #267 squash-merged at 360cb6a. Round 4 approved. Independent verification covered Google thought and candidate accounting, contradictory usage and strict schemas. Direct upstream reference access unavailable. Recheck against deployed provider before live use.
