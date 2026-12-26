# M4-T05 Wrap a fresh key for each standard envelope

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T05-envelope-keys |
| Base | milestone/M4 |
| Depends on | none |
| Requirements | SIG-4, SIG-5 |
| Security-sensitive | yes |

## Goal

Let the signing worker generate a new standard envelope key and protect it under the existing company key.

## Scope

Internal packages/signing/src/envelope-keys.ts and related internal helpers, ADR 0029 under docs/decisions and tests. Use the established company-key helper conventions and shared payload cipher where applicable. See architecture section 5. Use a GUID for company and envelope identity and a positive bounded integer key version. No director, guest, document or approval logic. Leave package exports, server I/O, sealed mode key derivation and document encryption for later.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use platform cryptography, a fresh 256-bit data key per envelope and authenticated encryption with domain separation, fresh nonce and versioned associated data binding the company, envelope and key version. Reuse established byte validation. Reject sealed use, malformed values and noncanonical encodings. No settings lookup or key persistence.
- [ ] Test independent generations, round trip, cross-tenant, cross-envelope, cross-purpose and version substitutions, wrong key, mutation and truncated inputs. Specify caller-owned buffers and clearing temporary data. Tests and error messages must disclose no key material.
- [ ] Record choices, lifecycle, usage limitations and recovery boundaries in the ADR. Keep key handling within packages/signing.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Independent standard key wrapping after T01.

- todo — T01's outstanding director identity rule is independent of standard key wrapping. Implement the internal helper against architecture section 5.

- in_progress — Bind fresh standard keys to company, envelope and key version. Reuse shared byte handling, prevent sealed use and document ADR 0029.

- in_review — PR #405 at fb322ed. Hosted run 51956985734 passed. Independent review assigned. Verify key ownership and separation by tenant, envelope, key revision and mode.

- changes_requested — Round 1 on PR #405. Missing regression for generated key cleanup on a failed wrap.

- changes_requested — Fix 1 assigned at fb322ed. Prove the generated buffer is cleared after a wrapping failure using a boolean assertion and no secret output. Preserve runtime behavior.

- in_review — PR #405 at 6f1bc0f. Hosted run 51960709914 passed. Independent review assigned. Round 2 checks the failed-wrap buffer cleanup and safe failure output.

- in_review — APPROVE. Hosted run 51960709914 passed. Round 2 approved. Standard key wrapping checks tenant, envelope, revision and mode. Failed wrapping clears the generated key.

- done — PR #405 squash-merged at 7b411bb. Round 2 approved. Standard key wrapping checks tenant, envelope, revision and mode. Failed wrapping clears the generated key.
