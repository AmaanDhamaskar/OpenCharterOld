# M4-T04 Isolate envelope state and key references

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T04-envelope-storage |
| Base | milestone/M4 |
| Depends on | T01, T02, T05, T08 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-8, SIG-9, ROLE-3, ROLE-4 |
| Security-sensitive | yes |

## Goal

Lay the private company-scoped storage foundation for immutable reviewed envelopes and secure sends.

## Scope

One additive migration after the M3 sequence in supabase/migrations, rollback-only tests in supabase/tests and docs/signing-storage.md. Start with the envelope header and mode/key constraints. Leave children, authorizing operations, audit events and service RPCs for later tasks. Follow decision 0027 and T02. Reuse T05's exact standard wrap representation and T08's sealed public parameters. Separate server-protected delivery metadata from sealed content. Keep the company and envelope GUID identity separate from a review revision GUID. Bind each immutable review GUID to its exact positive revision number (up to 2147483647) scoped to this envelope. Reserve a valid tenant-qualified reference to both forms for T06 events and T08 sealed access. Use the separate key version for standard wraps.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use compound tenant and resource references, immutable identity and explicit version and lifecycle constraints. No plaintext document, field value, recipient address, content key, passphrase or raw capability in storage. Standard requires a wrapped data key. Sealed must never accept a server-recoverable key. Reject mixed modes.
- [ ] Keep envelope rows inaccessible to browsers, Agent routines and unrelated workers. Enable RLS, all four operation policies and least privilege including default grants. Use shared helpers. Exercise every role and operation with positive authorized control, cross-tenant and bypass denials. Test malformed keys, mode mismatches and altered identities.
- [ ] Document where later operations enforce transitions, current authority, revocation, linked approvals and version checks. No exposed approval or send path in this task.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — First migration in the signing sequence.

- todo — Wait for T05 and T08 as well as T01 and T02. Match both key formats in the first migration.

- todo — Bind review revision GUIDs and numbers together across the event and encryption formats.

- in_progress — First signing migration. Bind both review identifiers to one revision and distinguish standard wrapped keys from sealed public parameters. Test all roles and operations.

- in_review — PR #409 at 6944eb0. Hosted run 51969498924 passed. Independent review assigned. Check the header, exact immutable review bindings, mode isolation and four-operation RLS tests.

- changes_requested — Round 1 on PR #409. Isolate update and delete policy tests from select and check each history trigger independently.

- changes_requested — Fix 1 assigned at 6944eb0. Use constant assignment and unconditional delete against synthetic fixtures only in rollback tests. For finding 2 never issue TRUNCATE. Assert each table's enabled BEFORE TRUNCATE statement trigger, event, condition and exact shared rejection function in pg_catalog. Prove that function raises the expected SQLSTATE through safe mutation-denial tests.

- in_review — PR #409 at 22053b1. Hosted run 51973090100 passed. Independent review assigned. Round 2 checks independent write denials and exact catalog definitions for both history triggers without issuing destructive commands.

- in_review — APPROVE. Hosted run 51973090100 passed. Round 2 approved. Verified both private tables, standard and sealed isolation, independent RLS write denials and history triggers.

- done — PR #409 squash-merged at bd8c077. Round 2 approved. Verified both private tables, standard and sealed isolation, independent RLS write denials and history triggers.
