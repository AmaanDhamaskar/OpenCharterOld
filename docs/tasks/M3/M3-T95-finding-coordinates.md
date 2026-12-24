# M3-T95 Bind encrypted term evidence to deterministic finding requests

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T95-finding-coordinates |
| Base | milestone/M3 |
| Depends on | T32, T33, T34 |
| Requirements | AG-3, AG-4, AG-9, ROLE-4 |
| Security-sensitive | yes |

## Goal

Ensure only the exact mismatches and citations established by T33 from authorized, authenticated evidence can reach T32, even when replaying an earlier graph result.

## Scope

Internal packages/agent/src/sweeps/filing with focused tests and docs/finding-coordinates.md. No public API edits, database operations, plaintext persistence, new arithmetic or model calls.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Derive the exact T32 filing coordinates from T33 and T34 results. Recheck a proposed finding against the trusted deterministic detector over current, independently supplied inputs. Emit only approved bounded coordinates and current manifest references. Preserve the exact source and reviewed decision ordering. Never derive or accept citation IDs from a proposed finding alone, graph output or model instructions.
- [ ] Use real detectors on synthetic data. Exercise a valid amount and a single valuation cap, a converted instrument with no recorded cap, unrelated affirmative citations on the same instrument, generic labels, wrong or stale versions, changed and conflicting reviews, partial input, mismatched severity or scope and exact manual deadline freshness. No unsupported candidate can produce a filing request. Explain the separate database checks and encrypted payload trust boundary.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T32 round 1 finding 2 spans two layers. SQL verifies clear ledger shapes and receipt metadata. Authenticated proposal fields and quotes are checked in the trusted detector path before any filing.

- in_progress — Use the real detectors and T32 request format. Recheck each citation and full review manifest from trusted inputs. T89 also verifies the full manifest for read freshness. Internal files only.

- in_review — PR #316 at 8359bfc. Hosted run 51587277455 passed. Independent review assigned. Check full and cited review order, fresh evidence, conflicting inputs and T32 compatibility.

- in_review — APPROVE. Hosted run 51587277455 passed. Round 1 approved. Replays trusted T33 and T34 detectors before emitting T32 coordinates. Preserves full manifest and citation order.

- done — PR #316 squash-merged at b0e0b51. Round 1 approved. Replays trusted T33 and T34 detectors before emitting T32 coordinates. Preserves full manifest and citation order.
