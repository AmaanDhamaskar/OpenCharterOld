# M2-T56 Define the Equity worker command and receipt contracts

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T56-equity-wire |
| Base | milestone/M2 |
| Depends on | T04, T22, T47 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Isolate the bounded worker protocol needed by T26 and T57. T47 stores verified proposals, T22 records authenticated human decisions directly, and T23 consumes an approved request.

## Scope

Only packages/core Equity command contracts, public exports, matching tests and docs/equity-wire.md. No new routes or mutation handlers, model, financial calculations, schema validation engine or I/O.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use strict Zod request and response schemas for native proposals, import proposals and execution of an existing approved proposal. No command can approve. Bind company, user, expected revision as an exact string, operation, stable request or submission IDs and appropriate digests. Validate evidence links and byte framing. Keep untrusted OCF bytes intact for authoritative worker decoding, including original number tokens. Define safe cumulative transport and operation limits compatible with T47.
- [ ] Check canonical encodings, maximums, user and tenant substitution, mismatched operation, stale revision, evidence shape, ambiguous or unexpected keys, bad digests and wrong receipt identity. Match T47 receipt semantics and document the execution acknowledgement for T23. Never put credentials in a command or return submitted objects through a receipt.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T22, T47.

- in_progress — Executor assigned the private command and receipt contracts. Preserve original bytes, bind exact current grants, revision and receipt identities, and keep decisions out of the worker protocol.

- in_review — PR #120 at 95d1a30. Fresh independent review assigned.

- changes_requested — Round 1 found excessive JSON expansion possible before validation and a prior revision one higher than T47 permits. Align filenames with T12. Fix 1 queued.

- changes_requested — Fix 1 assigned. Bound structural work before parsing, split prior and resulting revision maxima and accept the same portable filenames as T12.

- in_review — PR #120 at 66d2e5d. Fix 1 caps outer JSON structure before materializing data. File naming agrees with T12 and prior revisions with T47. Independent second review assigned.

- in_review — APPROVE. Hosted run 49286206910 passed. Independent submission identity, revision ceilings and cumulative bounds verified.

- done — PR #120 squash-merged. Bounded Equity command and response parsers approved. Decisions remain separate. T26 and T57 may consume these contracts.
