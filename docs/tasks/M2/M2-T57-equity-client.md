# M2-T57 Send scoped Equity commands from the authenticated web server

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T57-equity-client |
| Base | milestone/M2 |
| Depends on | T04, T56 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Separate the server caller from the worker receiver in T26. Verify trusted workspace identity and relay explicit typed commands over the private worker connection.

## Scope

Only apps/web/lib/equity server worker client, web transport utilities shared with the vault as needed, tests and docs/equity-client.md. No worker startup, handlers, browser route, new public variables or package exports.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use the T56 contracts and existing private worker origin with a dedicated POST /equity path. Verify the exact session, actor, company and current T04 authority. Independently enforce receipt binding. Require TLS across hosts or literal 127.0.0.1 for HTTP, strict configured origin and no credentials in URLs. Reject redirects, ambiguous replies, compression and partial or oversized messages. Enforce cancellation, monotonic deadlines, no caching and fixed errors. Never retry an uncertain commit automatically.
- [ ] Use synthetic mocked transports to cover all operations, wrong session, changed grant, wrong tenant, invalid origins, timeouts, cancellation, oversized or malformed replies and acknowledgement substitution. Preserve all vault behavior and keep credentials server-only. Document the explicit request contract and safe handling of uncertain results.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Rewritten scope after round 3

I read the full diff and both corrective changes through 1165972. The exact response length and receipt binding passed, but a generic socket end alone cannot demonstrate authenticated TLS shutdown. Keep the single-response rule and narrow remaining work to HTTPS completion and the shared origin compatibility check. Preserve all existing authority and ambiguity checks.

- [ ] With supported Node 24 APIs distinguish a clean TLS shutdown from a raw connection closing after valid-looking response bytes. Use standard TLS validation and no custom cryptography, private runtime fields, environment bypass or retry. Preserve local HTTP and normal HTTPS success.
- [ ] Add an isolated regression for both outcomes with a synthetic loopback peer or equivalently verified transport. Do not store keys or print credentials, payloads or raw traces. Preserve the prior Vault origin behavior or document stricter syntax. A fresh reviewer must verify the complete task and this change.

## Log

- todo — Wait for T04, T56.

- in_progress — Executor assigned the web server client. Enforce T56, exact session and receipt identity, cancellation and no retries. No worker startup, UI or browser changes.

- in_review — PR #127 at e21d616. Fresh independent review assigned.

- changes_requested — Round 1 blocked. A response could look complete despite a parser error or silently discarded headers.

- changes_requested — Fix 1 assigned. Reject ambiguous transport completion and ensure all response headers are checked within a byte bound. Include both regressions and deployment prerequisites.

- in_review — PR #127 at da36215. Fix 1 waits for transport completion and validates all bounded headers. Independent second review assigned.

- changes_requested — Round 2 blocked. Node can discard a second response without a parser error.

- changes_requested — Fix 2 assigned. Verify exactly one bounded worker response before confirming any receipt. Cover ambiguous framing with synthetic transports and retain fixed uncertainty after one POST.

- in_review — PR #127 at bb6ff87. Fix 2 requires one response ending at the declared length. Independent third review assigned.

- changes_requested — Round 3 blocked. Rewritten after personal review to isolate authenticated TLS completion. Independent verification required.

- changes_requested — Rewritten scope assigned. Prove the response stream ended cleanly on HTTPS, with one POST and a fixed uncertain result if proof is missing.

- in_review — PR #127 at cdcb381. Rewritten HTTPS completion and Vault compatibility checked with synthetic loopback peers. Fourth independent review assigned.

- in_review — APPROVE. Hosted run 49315938343 passed. Verified one POST, authenticated TLS shutdown, fixed uncertainty and Vault compatibility.

- done — PR #127 squash-merged. One exact bound response required. HTTPS deployment requires HTTP/1.1, explicit content length and graceful TLS shutdown.
