# M4-T119 Prepare one authorized signing message and classify its SMTP response

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T119-signing-mail-contract |
| Base | milestone/M4 |
| Depends on | T12, T13, T88, T98 |
| Requirements | SIG-1, SIG-2, SIG-5, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Build the closed message and outcome rules for the private, one-recipient transport. Keep ambiguous observations pending.

## Scope

Internal private TypeScript helpers and tests under apps/worker/src/signing/ and docs/signing-mail.md. Use the exact T98 contract and T13 canonical credential formats. No network, connection, dispatch, outbox, credentials at rest, key management, configuration changes, new dependencies, public export, template engine or integration with the Agent.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Validate every scalar by type and bound before invoking schema checks on the snapshot, nested scope, custody, callback and envelope. Keep arrays and records closed and free of invoked getters, coercion and proxies. Never let a malformed input or exception escape either boundary. Preparation returns undefined and classification returns unknown on failure.
- [ ] Add synthetic table-driven coverage across scalar positions for throwing length getters, accessors, proxies and wrong primitive types. Assert no caller code ran and keep diagnostics fixed. Rerun the complete T119 suite including both earlier rounds.
- [ ] Construct a single plain-text message and exact envelope only from a trusted, currently authorized dispatch snapshot. Validate closed inputs, origin, sender, reviewed recipient, generation, purpose and deadline, conservative available time and exact dispatch Message-ID. Separate viewer and signer invitation fragments and code-only mail. Exclude custom headers, query parameters, attachments, document metadata and control characters. Return transient data only to the private delivery boundary.
- [ ] Classify the actual pinned unpooled Nodemailer result shape per T98. Match the final reply, one exact accepted recipient and envelope, expected Message-ID and absence of contradictory evidence. Treat unqualified errors, partial or malformed results, timeouts and uncertain handoff as unknown. Never return sensitive fields, claim mailbox control, infer local commit, or authorize any retry. Document all independent caller and relay checks still needed.
- [ ] Test exact synthetic messages, both signing purposes, secure send, code separation, short windows and equality, malformed addresses and origins, mixed recipient replies, transport exceptions and mutation. Prove closed diagnostics without printing the message or bearer, including on test failure.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the exact message shape before connecting the isolated SMTP peer.

- in_progress — Prepare and classify one synthetic, already authorized message. Keep SMTP offline and unknown results unresolved.

- in_review — PR #538 at f495e01. Hosted run 52337635495 passed. Independent review assigned. Check T13 scope and credential syntax and exact T98 transport projection. No live mail.

- changes_requested — Round 1 on PR #538. Reject contradictory padded status lines and malformed callback evidence.

- changes_requested — Fix 1 assigned at f495e01. Use descriptor-safe closed validation and realistic fixtures for the qualified pin. Treat unsupported relay-specific fields and ambiguous outcomes as unknown.

- in_review — PR #538 at c6bc8fe. Hosted run 52344588691 passed. Independent review assigned. Check descriptor-safe parsing, padded contradictory replies and supported optional fields.

- changes_requested — Round 2 on PR #538. Enforce consistent enhanced SMTP statuses across the entire reply.

- changes_requested — Fix 2 assigned at c6bc8fe. Check final DATA evidence against the EHLO capabilities and all reply lines. Cover matching, missing, conflicting and malformed enhanced statuses.

- in_review — PR #538 at 607c28d. Hosted run 52352164209 passed. Independent review assigned. Review consistent enhanced responses, the advertised extension and preservation of callback checks.

- changes_requested — Round 3 on PR #538. Unchecked scalar values may invoke getters in validation and prevent the fixed unknown result.

- changes_requested — Task rewritten after round 3 under protocol §4.5. I read the full PR and both fixes. Only the response scalar is guarded explicitly at 607c28d. A thrown exception after handoff would leave the result ambiguous. Reassign PR #538 for a complete primitive input check and preserve both SMTP fixes.

- in_review — PR #538 at f717f68. Hosted run 52359346782 passed. Independent review assigned. Verify rewritten criteria on every scalar and earlier callback evidence fixes.

- in_review — APPROVE. Hosted run 52359346782 passed. Round 4 approved. One exact message per prepared dispatch. Unknown SMTP results stay unresolved. All three earlier findings have regression coverage.

- done — PR #538 squash-merged at c3c22f0. Round 4 approved. One exact message per prepared dispatch. Unknown SMTP results stay unresolved. All three earlier findings have regression coverage.
