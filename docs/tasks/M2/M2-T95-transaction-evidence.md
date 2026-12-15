# M2-T95 Reconcile posted and proposed transaction evidence

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T95-transaction-evidence |
| Base | milestone/M2 |
| Depends on | T15, T24, T60, T73, T82 |
| Requirements | EQ-1, EQ-4, EQ-5, EQ-8 |
| Security-sensitive | yes |

## Goal

Give T21 and T69 one deterministic, server-side view of missing and present links on the exact OCF revision. Keep evidence of corporate consent separate from approval to post.

## Scope

Internal packages/equity evidence join and tests, docs/equity-evidence.md. Use the existing T73 and T60 shapes and validated T15 or T82 inputs. No changes to public APIs, SQL, clients, authorization, other replay modules or dependencies.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Bind T73 evidence to the exact ordered stored transaction row IDs and OCF IDs. Combine with validated proposed transaction links by exact ID and kind. Include both stakeholder events. Reject stale, duplicated, omitted or substituted row identities, cross-batch links and nontransaction targets. Do not normalize IDs. Preserve each verified document and version pair. State which identity and authority checks belong to callers and SQL.
- [ ] Return one immutable-by-construction view per transaction in ledger order with instrument and consent each independently present or missing. Missing links remain findings. An incomplete or contradictory snapshot is a hard error. Test posted-only, initial import, incremental proposals, independent absences, reordered records, both event types and hostile IDs using actual boundary shapes. Keep work bounded and errors fixed. Never load documents or infer authority from supplied links.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the evidence join from T69 preview and T21 findings.

- in_progress — Assigned the internal evidence join to one executor. No public exports.

- in_review — PR #168 at 60188cb. Hosted run 49463470258 passed. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49463470258 passed. Verified exact document versions and separate missing instrument and consent states for existing and proposed records.

- done — PR #168 squash-merged at c616e11. Verified exact document versions and separate missing instrument and consent states for existing and proposed records.
