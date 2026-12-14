# M1-T23 Reproducible Lumen Labs record and vault walkthrough

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T23-vault-exit |
| Base | milestone/M1 |
| Depends on | T17, T18, T21, T22, T59, T61, T64, T67, T68 |
| Requirements | REC-1, REC-2, REC-3, REC-4, REC-5, REC-6, REC-7, REC-10, ADM-6 |
| Security-sensitive | yes |

## Goal

Supply a repeatable end-to-end M1 exit test against a disposable Lumen Labs project.

## Scope

Synthetic signed agreement fixture generator, isolated Playwright runner and browser scenarios, worker test environment and demo documentation only. Coordinate workflow changes if necessary.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Start real web, worker and local Supabase using ephemeral in-memory test credentials. Upload a fictional signed document, wait for extraction, confirm and correct values, and navigate back to precise version, page and quote. Verify cross-role privilege/search exclusion, evidence and point-in-time record views.
- [ ] Preserve existing demo projects, run no live models and do not store any credential. Test the failure path, teardown, cold startup and representative unsupported content. Document the repeatable command and local prerequisites.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T17, T18, T21, T22.

- todo — Reuse the T59 fixtures and their expected quotes for final end-to-end assertions. Verify privileged exclusion separately.

- todo — Confirm the standard smoke and Auth stages run consecutively without leaving stale listeners before the full vault walkthrough.

- todo — Verify the gateway preflight and final log checks with T64 during the full disposable walkthrough.

- todo — Confirm the protected dev entry point with a noncredential marker. Use only production builds for disposable Auth and worker-backed tests.

- todo — Run the full authenticated flow through the redirect-protected session client and proxy.

- in_progress — Executor assigned a production browser walkthrough using the real upload UI and disposable T66 extraction project. Verify all eight signed fixture terms, corrections, exact citations, privileged exclusion, search across every window, history and closing evidence. Document the repeatable command and teardown.

- in_review — PR #96 at eb3b51d. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49250747531 passed. Independent checks passed with 2,350 unit and 95 browser tests plus the three standalone walkthrough cases. The reviewer verified cleanup of the disposable test project and listeners.

- done — PR #96 squash-merged. Signed fictional agreement, eight citations, privileged search exclusion, historical decisions and closing evidence verified. The milestone review repeats the walkthrough from a clean checkout.
