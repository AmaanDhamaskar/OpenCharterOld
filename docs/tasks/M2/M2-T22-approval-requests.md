# M2-T22 Record immutable Equity proposals and explicit admin decisions

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | todo |
| Branch | task/M2-T22-approval-requests |
| Base | milestone/M2 |
| Depends on | T04, T06 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide a tenant-scoped proposal and decision journal for human review of native batches and OCF imports.

## Scope

One new migration after T06 with tests and docs/equity-approvals.md. No ledger writes, raw browser inserts or generic execution RPC.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Bind each immutable request to a verified proposer, exact batch and digest, tenant, expected revision, operation, submission identity and origin. Only a trusted validating worker can persist draft payloads. Separate requests from the approved ledger. Use a fresh authenticated admin decision against the exact content with explicit approve or reject. Reject unauthorized decisions, stale input, mismatched digest, replacement, duplicate and replay. Audit without payloads.
- [ ] Test policies for every role and operation, cross-tenant denial, malformed inputs, changed authority, and transaction rollback on audit failure. Harden privileges, search paths and direct access. Preserve actor and evidence for later consumption by T23.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T04, T06.
