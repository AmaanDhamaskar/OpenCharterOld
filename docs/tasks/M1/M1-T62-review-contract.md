# M1-T62 Shared request and response validation for term review

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T62-review-contract |
| Base | milestone/M1 |
| Depends on | T04, T07, T13, T28, T39, T53 |
| Requirements | REC-4, REC-5, REC-6, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T14 and T17 the same strict review and decision wire contract. Keep it independent of server credentials and implementation. Follow decisions 0009 and 0011 and the [read contract](../../extraction-reads.md).

## Scope

New pure schemas, types and tests in packages/core with index exports, worker dependency on @opencharter/core via workspace and corresponding lock entry, plus contract documentation. No new third-party dependencies, handlers, encryption, storage or web code.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide strict request and response schemas for review and decide. Identify an exact document and version. For review return safe status and current-head information, page counts and when ready the requested page text only, with ordered suggestions and recorded decisions for the version. Support a page with no suggestions and a ready document with none. Preserve stable zero-based indices, complete proposals and exact one-based page and UTF-16 source locators, human decision identity, action, actor, timestamp and reviewed value. Do not include tokens, envelopes, keys or raw errors. Document the exact shape and which consistency checks T14 and T17 must perform on each response.
- [ ] Accept only explicit confirm, correct or dismiss requests with a proposal index and a bounded replacement only for correction. Derive all evidence, authority and decision metadata in T14. Return a minimal acknowledgement bindable to the authenticated user and request. Enforce strict shapes, size and count bounds, well-formed Unicode and internally consistent status, decision and locator fields. Keep monetary values as strings and UTC times precise. T50 and T60 remain responsible for authenticating stored evidence and checking field semantics in T14.
- [ ] Test every state and action, historical reads, unexpected identity or source fields, Unicode, count and index boundaries, wrong page excerpts, duplicate or inconsistent decisions and T04-compatible proposal examples. Preserve the 12 MiB transport ceiling. Include one test of the worker consuming the shared schema via its normal Node runtime or document and demonstrate this with a command.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T07, T13, T28, T39, T53.

- in_progress — Executor assigned the shared core schemas and worker workspace dependency. Keep decision semantics with T60 and authenticate source material in T14. Include an explicit exact-page request and decision binding for T63.

- in_review — PR #72 at d771e90. Fresh independent review assigned.

- changes_requested — First fix assigned. Test strict schema composition through both existing transports, correlate each explicit submission and reject contradictory overlapping quotations on all cited pages. Keep actor, decision ID and source authority with the worker.

- in_review — Round 2 assigned locally at f4a17e3. Web and worker transport regression tests are included in scope. Queue the PR update behind T47 or T67 to protect Auth callbacks in hosted checks.

- in_review — PR #72 at cd7bb5b. Round 2 covers strict web and worker transport composition, submission identity and overlapping citations. Hosted checks can now use T67.

- in_review — APPROVE. Hosted run 49149796810 passed. The independent run passed 1,688 unit tests, the Node 24 worker smoke check, all 14 proposal fields and 400 overlapping quote cases.

- done — PR #72 squash-merged. T63 creates a fresh server-side UUID for each submission. T14 echoes it after verifying the persisted receipt and generates the decision ID independently.
