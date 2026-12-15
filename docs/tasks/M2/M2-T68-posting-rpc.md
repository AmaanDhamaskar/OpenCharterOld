# M2-T68 Bind privileged Equity RPCs to verified worker inputs

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T68-posting-rpc |
| Base | milestone/M2 |
| Depends on | T23, T24, T26, T60, T66 |
| Requirements | EQ-1, EQ-2, EQ-4, EQ-5, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Provide the narrow storage calls for T27 preparation and approved posting. T28 alone enables production use.

## Scope

Internal apps/worker Equity RPC adapter, tests and docs/equity-worker-rpc.md. No startup, new SQL, web imports, service-role ledger queries or handler registration.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use fixed operation names for proposal, execution input, authorized posting recovery and commit. Bind caller, grant, revision, intent, evidence, exact ordered objects, decision identity and digests. Use T59 and T60 including independent receipt checks. Restrict privileged credentials to the worker. Apply bounded bytes, exact response shape, cancellation, deadlines, private origins, no redirects or caching, sanitized errors and no automatic retries. Keep reads separate from writes.
- [ ] Exercise each RPC with synthetic PostgreSQL shapes and denied substitutions, oversized and truncated input, changed grants, consumed requests, missing credentials and ambiguous acknowledgements. Ensure no sensitive upstream details or credential crossover.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T23, T24, T26, T60, T66.

- in_progress — Executor assigned internal worker proposal, execution input, recovery and commit RPCs. Use T60 and separate exact sender and approver checks. Do not enable production operations.

- in_review — PR #147 at ba154d4. Fresh independent review assigned including the one-line named Ajv import required by worker NodeNext. T28 alone enables runtime operations.

- changes_requested — Review 1 found a matching grant could let an anonymous Auth caller reach the privileged adapter.

- changes_requested — Fix 1 assigned. Reject anonymous and malformed anonymous claims on the verified caller token before any privileged operation. Cover all four operations. Production remains disabled.

- in_review — PR #147 at 2d56601. Second independent review assigned. Confirm all privileged calls reject anonymous and malformed claims even with a matching membership.

- in_review — APPROVE. Hosted run 49344100233 passed. Independent checks verified four storage operations, grant changes and anonymous caller denial. Native Node 24 import passed.

- done — PR #147 squash-merged. Worker RPCs remain internal and disabled pending T27, T28, T83 and T84.
