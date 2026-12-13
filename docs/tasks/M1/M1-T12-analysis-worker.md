# M1-T12 Process version jobs and store source-bound suggestions

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T12-analysis-worker |
| Base | milestone/M1 |
| Depends on | T02, T04, T08, T09, T11, T38, T42, T49, T50, T59 |
| Requirements | REC-4, REC-5, ROLE-4 |
| Security-sensitive | yes |

## Goal

Integrate durable claims with conversion, offline term proposals and encrypted result persistence through T49. T65 owns process startup once T61 isolates smoke tests.

## Scope

Worker document processor, internal integration with T49 and worker tests. No startup, environment or browser harness changes. No live model calls or provider SDKs.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Run against a configured company ID with bounded concurrency, cancellation and restart recovery. Reauthorize at dispatch. Verify source integrity, isolate conversion and validate all proposals. Seal pages, generated PDFs and suggestions separately via T02, with no plaintext persistence in logs or events.
- [ ] Demonstrate processing of a synthetic multi-page agreement, exact citation recovery, protected error handling, retries and privilege exclusion. Document execution mode and the M3 model connection point. Do not grant a model any write path.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T02, T04, T08, T09, T11.

- todo — Use decision 0010 and the T38 RPCs. Respect per-request bounds, scope every claim to a configured company and never put source bytes or credentials in messages.

- todo — Use T42 for background transport. Check page and proposal counts and keep immutable order. See [decision 0011](../../decisions/0011-term-decisions.md).

- todo — Wire the T49 loop to the T12 processor through a callable internal function. T65 will configure it in worker startup. Use T50 before sealing immutable arrays and preserve byte-identical retries.

- todo — Use the public T59 agreement for source checks. Include the positive scanned Office publication case and active cancellation.

- todo — T65 owns configuration, activation and shutdown in the running process. T66 owns the browser fixture. T12 provides the callable extraction loop with explicit trusted dependencies and cancellation.

- in_progress — Executor assigned the internal processor and callable T49 integration. Include real synthetic agreement and scanned Office cases. Keep startup disabled until T61 and T65.

- in_review — First independent review assigned on local b1c8b61 after 170 opt-in integration checks. Queue PR creation until the milestone includes a protected Auth callback path via T47 or T67.

- in_review — PR #74 at 923595a. Independent review is underway. T67 now protects callbacks during hosted checks.

- in_review — APPROVE. Hosted run 49149721194 passed. The independent run passed 1,853 unit and 141 sandbox and conversion checks including real source validation, positive image-only Office publication and cancellation.

- done — PR #74 squash-merged. The callable loop is approved. T65 will enable it for a configured company after health isolation.
