# M4-T88 Choose the private signing transaction and session boundary

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T88-signing-service-authority |
| Base | milestone/M4 |
| Depends on | T10, T12, T13, T42, T51, T56, T71, T77, T79, T87 |
| Requirements | SIG-1, SIG-2, SIG-3, SIG-4, SIG-5, SIG-7, SIG-8, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Specify how the real web app and worker can invoke scoped signing operations without granting either direct access to private tables.

## Scope

Only proposed decision 0059, docs/signing-service.md and links in docs/ARCHITECTURE.md, docs/signing.md and docs/signing-reviewed-pdfs.md. Link the T71 private writes and logging section to ADR 0058 and its physical-session, pre-entry and commit safeguards. Inspect working Vault and Equity and Agent transaction boundaries and current self-hosting assumptions. No code, deployments, migration or new configuration.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Specify fixed receipt writing and recovery for the paired guest commands. Define the exact grants, non-bypass roles, protected context and forced RLS for insert and read, including how the credential worker resolves its exact scoped operation after loss of the original session. No user-chosen operation identity, direct table access, stored code-derived material, authorization or credential replay. Keep both counters and the receipt atomic.
- [ ] Qualify an unknown commit on the fifth failure with a fresh connection, a stale or replaced credential, exact and conflicting operation retries, successful session creation with lost reply, crossed scope, absent receipt and forced rollback. Prove no repeated charge, extra session, unauthorized read or release.
- [ ] Choose a concrete least-privilege transport and role design that can be qualified on isolated Supabase. Separate authenticated member calls, verified guest capabilities, private provider effects and certificate authority. Keep browser, service_role and Agent out of direct table access and never accept asserted grants or caller-controlled identity. Specify issuer and audience checks, request authentication, CSRF, replay handling and the database role, grants, search path, RLS, logging and commit settings required for each call.
- [ ] Trace one complete standard two-director flow, a sealed slot and a viewer release. Show where trusted T79 measurements and mailbox authentication are produced, bound to exact immutable rows and independently rechecked. Account for PostgreSQL transport size and memory bounds, audited streaming and no authority from a response before commit. Cover T87, session revocation, source version locks, exact grant ordering, expiry and T10 history. Explain how operations avoid holding database locks over external calls or exposing a partially verified result.
- [ ] Give a concrete sequencing and isolated test plan for provisioning, review, decisions, delivery, guest use, finalization and export. Reconcile with earlier decisions and identify any prerequisite changes. Verify against official versioned documentation and repository paths.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Fix the real transaction boundary before granting any signing service access.

- todo — Base the private transaction boundary on the reviewed T79 commitment and T87 diagnostic controls.

- todo — Carry T87’s logging cross-reference into the transaction design and specify the required driver and session qualification.

- in_progress — Define the private service and database transaction boundary using T79 and T87. Keep service access disabled pending qualification.

- in_review — PR #482 at 12edc42. Hosted run 52137561868 passed. Independent review assigned. Review the four private lanes, trusted request and transaction context, commit handling, transfer limits and qualification plan.

- changes_requested — Round 1 on PR #482. Guest session bootstrap depends on inaccessible metadata. A live Auth session row alone cannot establish the effective member deadline.

- changes_requested — Fix 1 assigned at 12edc42. Specify scoped preflight with RLS, grants and exact locked recheck. Define supported Auth policies and deadline enforcement. Include counter commits on incorrect eligible codes and qualification cases.

- in_review — PR #482 at 8e93835. Hosted run 52142216874 passed. Independent review assigned. Round 2 covers scoped guest preflight, compatible Auth profile enforcement and committed incorrect-code metering.

- changes_requested — Round 2 on PR #482. ADR 0034 requires timingSafeEqual in the worker under the credential locks. T42 also requires exact RLS permissions for pre-authentication metering.

- changes_requested — Fix 2 assigned at 8e93835. Preserve the T13 worker comparison and define a restricted metering context with atomic rollback and no release before confirmed commit. Specify grants and tests for fresh and existing budgets.

- in_review — PR #482 at b4b35b5. Hosted run 52147728027 passed. Independent review assigned. Round 3 covers T13 comparison under lock, T42 meter permissions and interruption controls.

- changes_requested — Round 3 on PR #482. No scoped receipt writer or recovery reader before full guest authorization.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I checked the five-file diff and the metering grants at b4b35b5. They permit the counter changes but omit the receipt path. The fifth failure closes normal verification, so lost-commit recovery needs separate authority. Reassign only that gap on PR #482.

- in_review — PR #482 at 6af1b98. Hosted run 52152520798 passed. Independent review assigned. Round 4 covers preauthorization receipt permissions and recovery after the fifth failed code or lost session reply.

- in_review — APPROVE. Hosted run 52152520798 passed. Round 4 approved. Restricted roles, guest comparison under lock and recovery of exact outcomes. T101 and T102 must qualify driver and privileges before activation.

- done — PR #482 squash-merged at b1f7ab9. Round 4 approved. Restricted roles, guest comparison under lock and recovery of exact outcomes. T101 and T102 must qualify driver and privileges before activation.
