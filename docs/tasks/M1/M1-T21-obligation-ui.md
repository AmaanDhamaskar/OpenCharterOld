# M1-T21 Scoped obligations and evidence navigation

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T21-obligation-ui |
| Base | milestone/M1 |
| Depends on | T19, T20, T54 |
| Requirements | REC-7, REC-10, ROLE-2, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Provide a shared list for authorized users to track obligations and related evidence.

## Scope

apps/web compliance and record views, relevant server actions, validation schemas and browser tests. Avoid unrelated UI and database changes.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support creation, filtering, owner, deadline or recurrence, status, rule reference, completion with evidence and accessible links with scoped server checks. Show precise record facts without advice. Omit inaccessible links and metadata.
- [ ] Test authorized and denied cases including direct URLs, stale changes, keyboard operation and responsive navigation. Use fictional examples only.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T19, T20.

- todo — Follow [decision 0012](../../decisions/0012-manual-obligations.md) for manual tracking, owner authority and evidence scope.

- todo — Use T54 for scoped manual operations. Verify the full evidence and stale-edit flows in the browser.

- in_progress — Executor assigned manual obligations in Compliance with T54 and decision 0012. Distinguish same-title evidence at selection and after reload. Preserve exact versions, safe POST transport and current authorization. Do not touch T17 vault pages or shared UI APIs.

- in_review — PR #91 at 792bc80. Fresh independent review assigned.

- in_review — PR #91 at 792bc80. Fresh reviewer assigned after interruption of round 1 before verdict. Recheck all stages on the unchanged task head.

- changes_requested — Round 1 found that the form accepts overlong fields but does not identify which value to correct or explain the limit.

- changes_requested — First fix assigned for field-specific, accessible guidance on rejected inputs. Preserve valid Unicode values and prove correction and resubmission in the browser.

- in_review — PR #91 at 2a0b8d8. Fresh second review assigned after adding field-specific guidance and keyboard correction tests.

- in_review — PR #91 at 2a0b8d8 passed hosted run 49213748855. Fresh reviewer assigned to finish interrupted round 2 including worker-backed tests.

- in_review — APPROVE. Hosted run 49213748855 passed. Reviewer verified keyboard recovery, evidence download and audit across 2,226 unit and 71 browser checks.

- done — PR #91 squash-merged. Round 2 approved. Compliance tracks manual obligations and links exact completion evidence under current authority.
