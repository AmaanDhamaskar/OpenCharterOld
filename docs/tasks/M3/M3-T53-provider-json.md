# M3-T53 Preserve exact provider usage values before validation

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T53-provider-json |
| Base | milestone/M3 |
| Depends on | T09, T11 |
| Requirements | AG-7, AG-9, INT-7 |
| Security-sensitive | yes |

## Goal

Prevent lossy JSON decoding or duplicate fields from turning a malformed usage report into a smaller valid charge.

## Scope

packages/agent/src/models/transport JSON response decoding and docs/agent-model-transport.md. Preserve T11 request and cancellation behavior. No provider SDK, network requests, billing database changes or new public exports.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Ensure every usage count handed to T09 has an unambiguous original integer representation. Reject or retain evidence for fractional tokens that round to integers, unsafe numbers, underflow, exponent notation and duplicate fields including escaped names. Support ordinary provider JSON where unrelated metadata can contain decimal values. Keep the original input private and bound depth, bytes and work.
- [ ] Exercise the real decoder using mocked HTTP with realistic valid envelopes and malformed usage. Verify unsupported values cannot produce a reduced settlement, while string content and valid nested data survive. Preserve fixed diagnostics, deadlines and cancellation. Document the contract for T19 through T21.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T09 needs exact usage evidence. Default JSON number conversion can discard a fractional part before schema validation.

- in_progress — Implement lossless usage decoding in the guarded transport and test ambiguous reports against exact settlement bounds.

- in_review — PR #256 at 39f0915. Hosted run 49669248485 passed. Independent review assigned. Verify exact integer decoding, duplicate-key denial and conservative settlement.

- changes_requested — Round 1 on PR #256. Unrelated nested metadata sharing the usage property name can wrongly reject an otherwise valid response.

- changes_requested — Fix 1 assigned at 39f0915. Validate exact integers throughout the top-level billing containers only. Preserve duplicate-key detection everywhere and exercise the regression through mocked HTTP.

- in_review — PR #256 at c8e4de3. Hosted run 49672554717 passed. Independent review assigned. Round 2 checks exact top-level usage and acceptance of unrelated nested decimal metadata.

- in_review — APPROVE. Hosted run 49672554717 passed. Round 2 approved. Verified lossless usage checks, rejection of duplicate keys and acceptance of unrelated decimal metadata.

- done — PR #256 squash-merged at 2adaf7d. Round 2 approved. Verified lossless usage checks, rejection of duplicate keys and acceptance of unrelated decimal metadata.
