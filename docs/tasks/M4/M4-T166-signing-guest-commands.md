# M4-T166 Validate pending guest requests and select the exact flow cookie

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T166-signing-guest-commands |
| Base | milestone/M4 |
| Depends on | T13, T88, T109, T120, T154, T155 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Produce the complete private broker-to-worker input for each T120 pre-verification operation from a single authenticated ingress observation. Keep the checked command inseparable from the exact normalized request.

## Scope

Private Node modules and tests under packages/signing/src/guest-browser/ plus docs/signing-browser-requests.md. No new dependency, public API, network, live keys, SQL, listener, session-stage acceptance or activation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the T154 gate in the same operation as parsing. Snapshot input once before any dispatch. Require one application/json Content-Type and an exact bounded, uncompressed byte body for every route. Validate with closed Zod schemas and check for duplicate or aliased fields before JSON coalescing. Define one canonical encoding for pending redeem, verify, resend, continue and logout. Accept only the necessary T120 fields per route, including null source challenge for redemption continuation, exact source challenge for resend continuation, and a positive unsigned 32-bit sequence for continue. Require the eight-digit string for verification. Never accept company, mailbox, operation UUID, purpose or authorities from callers. Preserve T154's start format and 64-byte limit.
- [ ] Bound cookie field count, total bytes and guest flow count before parsing. Resolve one exact T120 pending cookie by canonical body flow UUID, confirm the embedded gb1 selector and reject malformed or duplicate guest credentials even across split headers. Keep parallel tabs separate. Never forward unrelated cookies or any cookie on start. Preserve the exact proof values and route normalized for T155 verification. No proof grants authority at this layer. Keep raw data private to the transient request and use fixed failures without echoes or logs.
- [ ] Exercise all pending commands, signer and viewer starts, T155-produced values and realistic multiple-tab inputs. Cover duplicate fields and credential names, split cookies, missing fields, invalid selectors or encoding, crossed proofs and stages, expired shell proof, route mismatch and byte limits. Document the precise worker handoff, later session routes, error handling and outstanding deployment gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Finish the closed pending-command input after T154.

- in_progress — Compose T154 with exact bounded body checks and per-flow cookie selection for the T155 worker.

- in_review — PR #558 at 1d7f22f. Hosted run 52432664643 passed. Independent review assigned. Round 1 checks the canonical pending commands, cookie selection and T155 handoff. CMS run 52432664780 passed.

- changes_requested — Round 1 on PR #558. Keep unrelated valid cookie pairs from blocking other tabs and avoid proof values in diagnostics.

- changes_requested — Fix 1 assigned at 1d7f22f. Check duplicates separately from flow counts, isolate crossed-tab tests, update documentation and keep assertion failures data-free.

- in_review — PR #558 at 19ebd82. Hosted run 52437973032 passed. Independent review assigned. Round 2 checks unselected cookie pairs, distinct flow limits and private assertion failures. CMS 52437972953 passed.

- changes_requested — Round 2 on PR #558. The rejection helper can pass if it receives the wrong cookie.

- changes_requested — Fix 2 assigned at 19ebd82. Require explicit data-free denial for every invalid cookie set including the seventeenth flow. Preserve positive exact selection.

- in_review — PR #558 at 2cff8d9. Hosted run 52443015801 and CMS 52443015776 passed. Independent review assigned for round 3.

- in_review — APPROVE. Round 3 on PR #558. Round 3 approved. Bind the pending cookie to one exact admitted request and reject all invalid cookie sets.

- done — PR #558 squash-merged at 1ca413c. Round 3 approved. Bind the pending cookie to one exact admitted request and reject all invalid cookie sets.
