# M1-T42 Company-bound background extraction transport

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T42-extraction-rpc |
| Base | milestone/M1 |
| Depends on | T11, T31, T34, T35, T38 |
| Requirements | REC-4, REC-5, ROLE-3, ROLE-4, ADM-2 |
| Security-sensitive | yes |

## Goal

Keep worker polling and derivative publication separate from user-initiated vault operations. Reuse the T31 HTTP safeguards, T11 lease model, T34 receipts and T38 SQL contract.

## Scope

Worker internal service-rpc and extraction-rpc modules, their tests and transport documentation. No registration, migration or UI changes. Keep user requests backward compatible.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Only the configured company can be polled. Bind strict claim, failure, original and completion contracts to that company, version and lease. A null claim is valid. Never accept user identity or job calls through the synchronous vault interface. Strictly allowlist procedures and reject untrusted fields. Document the interface for T12.
- [ ] Enforce finite deadlines, cancellation, safe errors and separate byte limits per decision 0011. Retain all T31 protections including no redirects or credential exposure. Test the real PostgREST wire shapes with synthetic loopback fixtures, including no work, authority loss, bad receipts, cancellation and a combined publication above the public transport limit.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Split background transport from T12. Wait for T38 and the reviewed T34 and T35 interfaces.

- in_progress — Executor assigned dedicated extraction RPCs, using T38 receipts and T11 claims. Keep existing T31 signatures compatible for T09, with unchanged synchronous request limits.

- in_review — PR #53 at 0f34c3e. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49083780278 passed. Both local runs passed 670 tests. Additional loopback checks covered scanned Office publication, cancellation and serialization compatibility.

- done — PR #53 squash-merged. T49 owns polling and cancellation. Add a successful scanned Office fixture during T12 integration.
