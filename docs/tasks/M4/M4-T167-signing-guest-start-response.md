# M4-T167 Project a committed guest start to its cookie and tab response

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T167-signing-guest-start-response |
| Base | milestone/M4 |
| Depends on | T87, T88, T109, T120, T154, T155, T156 |
| Requirements | SIG-2, SIG-3, SIG-5, SIG-9 |
| Security-sensitive | yes |

## Goal

Define the worker-to-broker release of a single new pending binding and the broker's HTTP response. Keep the tab, cookie and private durable state separate.

## Scope

Private Node helpers and tests under packages/signing/src/guest-start/ plus docs/signing-guest-start-response.md. No new package, public API, network, SQL, route activation, cookie parser or session commands.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use actual T155 issueStart with the configured company, canonical HTTPS origin, trusted clock and admitted family. Own the transient issued result for a single operation. Only the credential path may obtain the exact T156 payload. Release no cookie or tab data until the same worker observes the exact successful T156 creation and confirmed commit. Require a closed matching operation, fresh clock and live deadline. Deny unknown, absent, mismatched or late confirmation. Make completion and abort single-use, dispose references on every path and document the trust required from a later qualified transaction adapter.
- [ ] Use a fixed, bounded Zod-validated projection on the authenticated private hop. Return one host-only T120 pending Set-Cookie with the exact gb1 selector, Secure, HttpOnly, SameSite=Strict, required path and conservatively rounded positive Max-Age from remaining time. Send no secrets in JSON beyond the initiating document's flow, tab proof and redeem, continue and logout command proofs. Enforce T120 response privacy and no redirect, caching, diagnostics or public correlation. Keep error responses generic and free of cookies.
- [ ] Prove positive signer and viewer round trips back to T155 and exact T156 state, crossed operation and flow denial, concurrent or repeated completion, expiry equality, rollback and lost commit, teardown, missing or surplus values and absence of private state in public projections. Document authority, clock, transport and one-dispatch requirements.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate start response release from private storage and worker state.

- in_progress — Release the exact T155 cookie and initiating tab proofs only after a confirmed T156 commit.

- in_review — PR #561 at 09f1aaa. Hosted run 52455631681 passed. Independent review assigned. Review the one-shot worker, confirmed commit and private response. CMS 52455631695 passed.

- in_review — APPROVE. Round 1 on PR #561. Round 1 approved. Release cookie and tab proofs after confirmed commit. Qualify the single bytea adapter before activation.

- done — PR #561 squash-merged at e82946e. Round 1 approved. Release cookie and tab proofs after confirmed commit. Qualify the single bytea adapter before activation.
