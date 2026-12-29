# M4-T179 Bind the guest start to one bounded PostgreSQL command

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T179-signing-start-frame |
| Base | milestone/M4 |
| Depends on | T87, T88, T101, T113, T123, T155, T156, T167, T175 |
| Requirements | SIG-2, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Encode the exact T167 worker projection for the T156 storage operation. Deliver one tested wire contract for the later guest entry point.

## Scope

Migration 20261201005630 under supabase/migrations/, rollback tests under supabase/tests/, private codec and tests under apps/worker/src/signing/ and docs/signing-guest-start-response.md. No role, policy or grant changes, new dependencies, service connections, activation or browser changes.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use one owned binary bytea argument and a single fixed, schema-qualified unnamed query for T88. Keep the six logical T156 arguments together, compare the independently configured coordinates with the durable projection and exclude all bearer values and the private operation UUID. Use Zod to own and check the exact T167 input. Specify a canonical, versioned frame. Derive the actual maximum size from the full T155 range including the longest allowed origin and key generation. Keep the T113 synthetic fixture bounds unchanged.
- [ ] Implement a private invoker helper with EXECUTE revoked for application roles and PUBLIC. Pin the search path and qualify every object. Enforce byte limits before decoding. Check every field, including UTF-8, exact canonical representation, duplicates, ranges and trailing data within a T87 protected block. Invoke T156 exactly once. Return one fixed success only after it completes. Preserve data-free diagnostics and T156 classifications. Completion remains tentative through commit.
- [ ] Test T155 projections for both families, maximum and overlong frames, crossed independent coordinates, stale time, malformed, duplicate, unknown and noncanonical values, denial without a write and exact durable row on success. Compare both codec implementations on a shared synthetic vector without retaining any usable secret. Document the remaining T88 protected context, role, driver and commit obligations.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Keep the T167 start coordinates and T156 durable record in a single bounded binary bind.

- in_progress — Migration 05630 and worker codec for the unassigned guest start. Serialize ahead of T183.

- in_review — PR #582 at 2d224b0. Hosted run 52563848460 passed. Independent review assigned. Check migration 05630, exact frame and fixed diagnostics against T156 and T167.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #582. SQL maximum vector rejection could conceal a one-byte cap error.

- changes_requested — Fix 1 assigned at 2d224b0. Prove 1,563 bytes reaches T156 and 1,564 does not, using separate rollback-only Repeatable Read in the disposable suite. Allow directly related scripts/db test wiring.

- in_review — PR #582 at 85baea3. Hosted run 52570985411 passed. Independent review assigned. Round 2 covers distinct PostgreSQL classifications at and above the maximum length.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #582. Origin validation depends on the PostgreSQL string literal setting.

- changes_requested — Fix 2 assigned at 85baea3. Use dollar-quoted origin patterns and verify the same boundary in a separate rollback-only session with standard_conforming_strings off.

- in_review — PR #582 at 1da5095. Hosted run 52578883727 passed. Independent review assigned. Round 3 checks PostgreSQL origin parsing and size limits under both string settings.

- in_review — APPROVE. Round 3 on PR #582. Round 3 approved. Migration 05630 checks the 1,563-byte frame with both PostgreSQL string settings.

- done — PR #582 squash-merged at 3e9df96. Round 3 approved. Migration 05630 checks the 1,563-byte frame with both PostgreSQL string settings.
