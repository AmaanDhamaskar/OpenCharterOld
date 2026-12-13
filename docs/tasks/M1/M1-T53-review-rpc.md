# M1-T53 Worker transport for authorized review, decisions and search

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T53-review-rpc |
| Base | milestone/M1 |
| Depends on | T13, T31, T34, T39, T42 |
| Requirements | REC-4, REC-5, REC-6, ROLE-3, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Split the verified SQL boundaries for human review and search from T14 and T15. Use the T39 read and T13 decision contracts with the existing authenticated T31 client.

## Scope

Internal apps/worker/src/documents review transport, T31 procedure allowlist, tests and directly related documentation. No web or worker route registration, background API changes, decryption, migration or handler implementation.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Support the four scoped T39 read operations and the T13 decision write. Allow only the documented arguments. Take tenant and actor exclusively from the T07 verified identity. Bind each result to the exact request, including version, derivative, purpose and decision identity where applicable. Preserve T31 response, request and error limits, no retries on ambiguous writes, cancellation and fixed failure behavior.
- [ ] Use strict validation of nested envelopes, applicable counts, states, timestamps and ordered unique identities or cursors. Limit decision ciphertext to 16 KiB each. Restrict search reads to text and reject unauthorized field combinations. No secrets, bodies, envelopes or upstream diagnostics in errors or logs. Keep wrapped material internal to the worker.
- [ ] Test the real RPC wire shapes with synthetic loopback responses including empty, revoked, historical and malformed cases. Test ID confusion, receipt mismatches and invalid encrypted payload framing. Preserve T31 and T42 behavior. Document the API for T14 and T15.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T13, T31, T34, T39, T42.

- in_progress — Executor assigned T13 and T39 worker transport on the approved T31 user API. Update docs/extraction-reads.md to reflect this split. Avoid the lower-level T49 service-rpc-transport changes.

- in_progress — The T31 allowlist also requires five names in service-rpc-transport.ts. Use the existing 12 MiB limit for each. Preserve T49 dispatch checks. Update the transport owner in docs/extraction-reads.md.

- in_review — PR #61 at 7e7c8d2. Fresh independent review assigned.

- changes_requested — First fix assigned to separate historical and current versions in loopback tests and align verified-identity docs. Hosted run 49099788730 passed.

- in_review — PR #61 at 0a52a07. Round 2 assigned. The historical version now tests successful review and denied search in the same fixture.

- in_review — APPROVE. Hosted run 49105103963 passed. 922 unit tests passed. The loopback review read succeeded for the historical version while search denied the same version.

- done — PR #61 squash-merged. T14 and T15 can use the scoped worker transport with verified actor and company.
