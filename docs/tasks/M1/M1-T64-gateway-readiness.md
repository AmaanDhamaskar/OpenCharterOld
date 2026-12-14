# M1-T64 Diagnose disposable verification logging checks without exposing links

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T64-gateway-readiness |
| Base | milestone/M1 |
| Depends on | T47 |
| Requirements | ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

The existing preflight check failed twice on T48 hosted run 49136245614 and once on M0-T20. The generic error covers transport errors, unexpected status, and a marker appearing in access logs. Distinguish those conditions and keep enforcement reliable at startup.

## Scope

Only the gateway readiness logic in scripts/local-supabase.mjs, related tests and documentation. Keep T47 browser and T61 health launchers, workflows and product code unchanged. No logging of gateway output or probe data.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Diagnose the startup sequence with synthetic fixtures on a dedicated disposable loopback stack. Distinguish connection errors, an unexpected response status and a logged marker in safe fixed diagnostic categories. Never include response bodies, URLs, tokens, generated probe values or gateway logs in errors. Record what can and cannot be reproduced.
- [ ] Use bounded readiness checks during the gateway reload. Require an expected redirect and confirmed absence of the probe marker before any fixtures or verification requests. Fail closed if the check cannot establish this, including log read failure or persistent startup errors. Do not disable guards, ignore logged verification requests or follow redirects. Preserve the post-test logging check.
- [ ] Cover transient and persistent startup problems, wrong responses, logged probes, unavailable logs and successful preflight with synthetic tests. Demonstrate consecutive disposable Auth runs, clean teardown, and no change to existing local projects.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T47.

- in_progress — Executor assigned the gateway verification preflight in scripts/local-supabase.mjs. Preserve T47 cancellation and deadline behavior. Use isolated disposable tests and omit all probe data from diagnostics. T61 owns only the independent smoke launcher.

- in_review — PR #81 at 883c0b3. Fresh independent review assigned.

- changes_requested — Round 1 requires a deadline for reload and positive checks for worker turnover and log collection before local verification requests.

- changes_requested — First fix assigned to bound both launchers and prove reload completion and log visibility. Keep all diagnostics fixed and use only disposable loopback projects.

- in_review — PR #81 at b3a60af. Fresh second review assigned for bounded reload, active worker checks and confirmation of log collection with a fixed synthetic record.

- changes_requested — Round 2 found that the successful stdout record alone does not establish stderr or earlier request completion. The reviewer reproduced both delays with synthetic fixtures.

- changes_requested — Second fix assigned to require completion on both streams for each attempt which could have reached Kong. Fail closed on ambiguous transport. Exercise both delayed-log orderings.

- in_review — PR #81 at be2c2c1. Third independent review assigned after verifying both streams per attempt and repeating preflight on one disposable gateway. Older projects may require a gateway restart.

- in_review — APPROVE. Hosted run 49198502426 passed. Independent tests verified consecutive Auth runs, two checks on the same gateway, full cleanup and 2,087 unit tests. Both log streams are required per request.

- done — PR #81 squash-merged. Round 3 approved. A gateway initialized by the older launcher may require a restart. Original hosted failure cause remains unknown.
