# M1-T12 Process version jobs and store source-bound suggestions

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | todo |
| Branch | task/M1-T12-analysis-worker |
| Base | milestone/M1 |
| Depends on | T02, T04, T08, T09, T11, T38, T42, T49, T50, T59 |
| Requirements | REC-4, REC-5, ROLE-4 |
| Security-sensitive | yes |

## Goal

Integrate durable claims with conversion, offline term proposals and encrypted result persistence in the running worker.

## Scope

Worker document processor, scheduler/bootstrap and worker tests. Only worker configuration touched. No live model calls or provider SDKs.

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

- todo — Wire the T49 loop to the T12 processor and configure it in worker startup. Use T50 before sealing immutable arrays and preserve byte-identical retries.

- todo — Use the public T59 agreement for source checks. Include the positive scanned Office publication case and active cancellation.
