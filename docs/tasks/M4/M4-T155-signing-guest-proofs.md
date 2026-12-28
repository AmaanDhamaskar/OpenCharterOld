# M4-T155 Bind the pending guest cookie, tab and command proofs to one flow

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T155-signing-guest-proofs |
| Base | milestone/M4 |
| Depends on | T13, T34, T35, T36, T88, T109, T118, T120 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the guest worker bounded T120 pre-verification proof issuance and checking primitives. Make a lost issuance reply recoverable only with the correct source proof and separate committed correlation.

## Scope

Private Node modules and tests in packages/signing/src/guest-proofs/ and docs/signing-guest-proofs.md. Follow T13 key custody and input handling. No new dependency, public exports, database writes, browser, broker routes, delivery or session implementation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Issue a fresh canonical flow UUID, gb1 cookie value, gt1 tab proof and distinct gc1 proofs for redeem, continue and logout. Generate fresh command proofs for verify, resend, continue and logout for a bound challenge and generation. Use independent platform randomness, a separate worker key and generation, closed Zod checks and canonical domain-separated one-way MACs with constant-time comparison. Keep all raw material out of the durable projection. Define exactly what a trusted worker supplies and what can reach the initiating tab.
- [ ] Authenticate each required proof against independently supplied flow state, configured company, HTTPS origin, family, flow, binding, tab and applicable command generation, stage, purpose, T13 scope, issuance and current challenge. Enforce the original binding limit of fifteen minutes, earlier live deadlines, shorter verification window and exclusive expiry without extending authority on rotations. Permit resend and pending logout for an expired or exhausted challenge only within their own limits. Verify a retained continue proof against its exact source generation separately from the current bundle. Never give an unbound proof authority to select a result. Require a separate committed issuance and live successor check in the integrating caller.
- [ ] Test canonical parsing, mixed cookie and tab, command and tenant substitution, attempt and family confusion, malformed or oversized values, expiry boundaries, proof rotation and retained continuation after a second lost response. Verify fixed errors and private output separation. Document verifier inputs and sizes, integration with T120 locks, sequence and retirement, remaining session and cookie transport gates. No action may be authorized by these primitives alone.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Implement worker proofs separately from broker admission and durable flow transitions.

- in_progress — Bind the pending worker proof set to its exact tab, stage and command, including the retained continuation verifier.

- in_review — PR #547 at ce94d16. Hosted run 52384649629 passed. Independent review assigned. Round 1 verifies the worker proof checks, command rotations and retained issuance continuation against T120.

- in_review — APPROVE. Hosted run 52384649629 passed. Round 1 approved. Pending cookie, tab and command proofs use separate verifiers. The worker must still check live committed state under lock.

- done — PR #547 squash-merged at 250171c. Round 1 approved. Pending cookie, tab and command proofs use separate verifiers. The worker must still check live committed state under lock.
