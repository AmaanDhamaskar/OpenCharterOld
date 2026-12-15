# M2-T109 Build validated native OCF setup objects for web proposals

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T109-setup-builders |
| Base | milestone/M2 |
| Depends on | T05, T15, T77, T80 |
| Requirements | EQ-1, EQ-2, EQ-6, EQ-11 |
| Security-sensitive | yes |

## Goal

Give the T32 forms a small server-only way to construct validated native OCF setup records. Preserve the user’s explicit values and never compute ownership in web code.

## Scope

New apps/web/lib/equity/setup-builders modules, unit tests and docs/equity-setup-builders.md. Use the existing validators and allow a focused packages/equity vesting-statements helper with unit tests and a narrow export through the existing @opencharter/equity/validation entry. Keep arithmetic in packages/equity. No changes to server.ts, other exports, routes, UI, SQL, network, authority decisions or persistence.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Define strict bounded input contracts and build the T77 native UTF-8 object array for issuer, stakeholder, common and preferred class with authorizations, stock plan, vesting terms and valuation. Support required setup transactions and references for each. Use exact string values and explicit choices. Bind references to the supplied verified ledger and batch, allow the initial empty issuer case, and reject missing, conflicting or unsupported inputs. Validate against the pinned schemas. Leave review, directory authorization, full ledger checks and submission to their existing boundaries.
- [ ] Exercise a fictional company from empty through dependent setup with production validators. Check exact bytes, field identity, dates, precision, reference and ID errors, malformed and extra fields, immutable inputs, explicit failure and safe diagnostics. Document required server-derived inputs and the T32 confirmation handoff.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate deterministic setup construction from the T32 UI and browser workflow.

- in_progress — Assigned T32 setup construction and strict schema tests. Use only existing APIs. Keep staging and authority in the caller.

- in_review — PR #185 at 2f6dce1. Hosted run 49489369619 passed. Fresh independent review assigned after the same head passed a rerun of the vault browser check.

- changes_requested — Round 1 requires exact v2 schedule validation, one ratio per explicit target and checks against prior same-day adjustments. Queue behind T69 for the equity API.

- changes_requested — Fix 1 assigned. Reuse the exact v2 schedule rules without circular imports. Reject conflicting ratio targets and existing same-day adjustments. Exclusive use of the public equity API for this fix.

- in_review — PR #185 at 252d193. Hosted run 49501357936 passed. Round 2 assigned for v2 vesting rules, explicit conversion targets and prior adjustments.

- in_review — APPROVE. Hosted run 49501357936 passed. Round 2 verified the exact v2 schedule, duplicate target and same-day adjustment fixes, including 9007199254740993.0000000001 shares. T113 supplies v1 terms.

- done — PR #185 squash-merged at b049b2b. Round 2 verified the exact v2 schedule, duplicate target and same-day adjustment fixes, including 9007199254740993.0000000001 shares. T113 supplies v1 terms.
