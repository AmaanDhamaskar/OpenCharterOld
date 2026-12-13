# M1-T59 Fictional Lumen Labs agreement and source expectations

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T59-lumen-agreement |
| Base | milestone/M1 |
| Depends on | T08 |
| Requirements | REC-4, REC-5, REC-6, ADM-6 |
| Security-sensitive | no |

## Goal

Provide one consistent synthetic agreement for worker tests and the interactive M1 walkthrough. Separate the fixture generator from T23 so T12 and T17 can exercise the same source.

## Scope

Test-only TypeScript fixture generator, test and usage notes under scripts or in a dedicated fixture file in apps/worker/src/documents. Keep the API callable from Node-based Playwright tests without importing production worker code into the browser. Reuse T08’s PDF helper where suitable. No production edits, binary check-ins, new dependencies, live models or new secrets.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Generate deterministic PDF bytes in memory for a clearly fictional signed agreement for Lumen Labs, Inc. Include visible fictional signatures, date and signatory roles and mark them as simulated. No real signatures, keys, legal advice or claims of cryptographic signature validity. Include at least two pages with realistic terms, an unambiguous decimal amount, named parties, date, a recurring phrase with a specific occurrence to cite, and a unique search phrase. Supply a second version with a changed term. Include a separately distinguishable text fixture with overlapping search terms for the privilege test.
- [ ] Supply independently specified expected page numbers and exact quotes for the supported labelled fields, including which occurrence of repeated text to expect. Keep these independent of T04 output. Test deterministic rendering, both versions, all relevant text and page assignments using real T08 inspection and conversion of the public demo versions under the existing opt-in integration flag. Never submit a privileged upload for automatic processing. Document how to import the generator and use its expectations in T12 and T23.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T08.

- in_progress — Executor assigned test-only signed fictional agreement generator. Verify public versions with T08. Keep T04 expectations independent.

- in_review — PR #65 at 5143459. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49122039498 passed. 1,095 unit tests and seven fixture tests passed. I separately verified eight exact proposals per PDF using sandboxed conversion and T04. See the integration note in docs/reviews/tasks/M1-T04.md.

- done — PR #65 squash-merged. Two synthetic agreement versions and one separate privilege fixture available for T12, T17 and T23.
