# M2-T33 Enter stock, award and financing issuance proposals

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T33-native-issuance |
| Base | milestone/M2 |
| Depends on | T32, T24, T111, T113, T132, T138, T140 |
| Requirements | EQ-1, EQ-2, EQ-3, EQ-4, EQ-5, EQ-7, EQ-11 |
| Security-sensitive | yes |

## Goal

Enable the full issuance families from the Equity workspace.

## Scope

Transaction proposal forms and builders for issuance, evidence pickers, tests and docs/equity-transactions.md. No independent ledger writes or client calculations.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Offer common, preferred, option, RSA, warrant, SAFE and note issuance with validated class, stakeholder and applicable terms. Capture completed financing instruments, investors, dates and amounts. Bind exact evidence versions and identify missing instrument and consent links, including two documents with identical titles. Show an explicit review step. Never trigger a closing.
- [ ] Test valid official transactions for each family, wrong scopes, unavailable evidence, invalid dates, exact prices and conflicting identities. Include a real browser proposal through human review and denial cases.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T32, T24.

- todo — Use T111 for OCF construction. T33 owns accessible forms, exact evidence version selection, live authority, T77 review submission and browser verification.

- todo — Select T113 v1 conditions for native restricted stock. Select the correct terms version and start for options.

- todo — Use T132 for instrument and consent choices. T33 owns their browser integration, live T77 submission and the administrator review test. Use T111 and T113 for native issuance.

- todo — Reuse T138 and the revised T32 recovery flow with T111, T113 and T132 to avoid a duplicate after losing a response.

- todo — Use T140 for SAFE and note terms. Cover its mounted interaction with the live T111 builder. Keep T132 evidence and the revised T32 and T138 recovery pattern for all native issuances.

- in_progress — Assigned /equity/issuance with T111, T132 and T140 controls. Reuse T32 and T138 for lost acknowledgements and T77 and T29 for submission and review. T34 follows this pattern for lifecycle transactions.

- in_review — PR #237 at 71d9e0c. Hosted run 49592780642 passed. Fresh review assigned on all seven issuance families, exact evidence, financing, authority changes and recovery after a lost acknowledgment.

- changes_requested — Review 1 requests an explicit separate draft after a lost request, imported plan support, complete stock terms, repeat financing references and reliable evidence loading.

- changes_requested — Fix 1 assigned at 71d9e0c on PR #237. Verify all five cases, including a mounted catalog failure and a request lost before reaching the server. Keep unresolved references available.

- in_review — PR #237 at cb5e8fb. Hosted run 49600566886 passed. Round 2 assigned. Verify retained, scoped references, both forms of stock plan, precise founder and vesting terms, subsequent financing references and the evidence catalog requirement.

- in_review — APPROVE. Hosted run 49600566886 passed. Round 2 approved. All seven issuance families and completed financing references use exact terms and evidence. Verified scope denial, decisions, recovery after loss and safe separate drafts.

- done — PR #237 squash-merged at 580aea6. Round 2 approved. All seven issuance families and completed financing references use exact terms and evidence. Verified scope denial, decisions, recovery after loss and safe separate drafts.
