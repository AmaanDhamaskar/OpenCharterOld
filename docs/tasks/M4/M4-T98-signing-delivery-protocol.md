# M4-T98 Define durable delivery, retry and reconciliation for invitations and codes

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T98-signing-delivery-protocol |
| Base | milestone/M4 |
| Depends on | T12, T13, T34, T35, T36, T42, T77, T88, T95 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Define how a worker can deliver one authorized invitation or verification code through the configured mailer while preserving expiry, one-time use and the recorded grant.

## Scope

Documentation only. Proposed decision 0068 and docs/signing-delivery.md. Inspect the actual mail, configuration, job, guest credential and provider implementations and T88. No provider connection, credential use, configuration change or implementation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Choose an existing supported transport or identify the minimum additional approved configuration needed. Verify against current official documentation. Trace authorization and guest-initiated delivery including resend and final confirmation. Bind operation, purpose, attempt, recipient, address history, consent link and current authority. Keep codes, bearer links and recipient addresses out of job payloads, durable logs, traces and diagnostics. Account for T13 one-way verifiers, fragment URLs, transient material custody, message lifespan and crash recovery.
- [ ] Specify transaction order, typed durable records, per-recipient idempotency and fencing, guest issuance budgets, independent ingress controls, revocation and audit. Identify the exact irreversible handoff point. Account for cancellation or grant changes before and after that point and avoid database locks across network I/O. Reconcile attempted, accepted and uncertain sends through actual transport capabilities. Never infer mailbox control from acceptance or blindly repeat an ambiguous effect.
- [ ] Trace a complete two-director sequence, parallel send, secure share, stale challenge, superseded credential, concurrent dispatch and timeouts before and after handoff. Identify implementation and isolated mailbox tests. Keep the Agent out of approval, recipient selection and delivery.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Set transport-specific recovery rules before making any invitation or challenge deliverable.

- in_progress — Define the authorized invitation and challenge mail handoff, crash recovery and reconciliation sequence using T95 and the available transport.

- in_review — PR #493 at 368b80c. Hosted run 52177312104 passed. Independent review assigned. Review SMTP handoff, uncertain outcomes, issuance windows and revocation races.

- changes_requested — Round 1 on PR #493. Specify post-pinning sealed confirmation authorization and prevent SMTP admission when required authentication is missing.

- changes_requested — Fix 1 assigned at 368b80c. Fix 1. Describe separate atomic authorization of each pinned attempt, preserve the later seal decision, enforce SMTP authentication and add the isolated denial case to the test plan.

- in_review — PR #493 at a6ecc9b. Hosted run 52181308300 passed. Independent review assigned. Round 2 covers explicit authorization for each pinned sealed attempt and enforcement of successful SMTP authentication.

- changes_requested — Round 2 on PR #493. Nodemailer forceAuth alone cannot prove an exact SMTP 235 acknowledgment.

- changes_requested — Fix 2 assigned at a6ecc9b. Fix 2. Specify the supported way to require the RFC 4954 response on that connection, denial tests for other replies and safe disabled behavior pending qualification.

- in_review — PR #493 at 515465d. Hosted run 52184937127 passed. Independent review assigned. Round 3 verifies SMTP 235 with the custom authentication hook before submission. Activation remains disabled.

- in_review — APPROVE. Hosted run 52184937127 passed. Round 3 approved. Require a separate pinned attempt authorization, verified SMTP profile and exact relay evidence. Preserve unknown handoffs without retry.

- done — PR #493 squash-merged at df2c30d. Round 3 approved. Require a separate pinned attempt authorization, verified SMTP profile and exact relay evidence. Preserve unknown handoffs without retry.
