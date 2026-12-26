# M3-T140 Require authenticated TLS for the private assistant broker

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T140-agent-broker-tls |
| Base | milestone/M3 |
| Depends on | T138, T143, T144, T145 |
| Requirements | AG-1, AG-5, AG-9 |
| Security-sensitive | yes |

## Goal

Resolve the second finding in [security audit round 2](../../reviews/M3-security.md). Protect the broker's worker secret and initiating bearer even when ambient Node settings are unsafe.

## Scope

apps/web/lib/agent server-side broker and related Agent web transports, dedicated tests and docs/agent-web.md. Include the server-only evidence bindings in apps/web/app/(workspace)/[workspace]/approval-actions.tsx and compliance/_obligations/{reads,proposal-selection}.ts and the propose-mode server read in compliance/obligations/[obligationId]/page.tsx under that workspace, and focused tests. No shared auth or core package changes. Preserve the established history TLS checks.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Cover both paths from [round 2](../../reviews/tasks/M3-T140.md), including every page of document and version choices. Recheck exact company and authorized identity, pending decision and evidence scope across waits. Bind the transport, check, bearer and deadline on the server for each invocation. Never capture credentials or transport functions in serialized server actions, responses, logs or client props. Preserve ordinary Compliance flows. Add denial and control tests.
- [ ] Use T144's isolated fetch at all direct Agent Supabase requests and through T145's session APIs. Supply the same trusted transport and dispatch checks to the T143 shared evidence paths. Test settings changes between requests as requested in [round 1](../../reviews/tasks/M3-T140.md). Keep T142 responsible for the Core ledger page requests and shared Equity session wiring.
- [ ] Explicitly verify HTTPS certificates and hostname for the private broker. Verify rejection of an untrusted certificate with a synthetic isolated loopback TLS test under NODE_TLS_REJECT_UNAUTHORIZED=0. No credentials may reach the test peer. Generate and discard test keys locally without logging or committing them. Keep ordinary verified HTTPS and the authorized loopback HTTP development path usable.
- [ ] Review the other credentialed web Agent transports for the same exposure. Prevent unsafe credentialed forwarding, including at agent-specific Supabase requests under insecure ambient TLS or network diagnostics. Retain T138 protections, bounded waits, fixed errors, authorization and session checks. Test normal and denied paths.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Protect the private broker and related web Agent requests under unsafe TLS configuration.

- in_progress — Verify HTTPS peer identity in the web broker and guard web Agent dispatch. Test the ambient TLS override with a synthetic peer.

- in_review — PR #386 at e7daf72. Hosted run 51846363981 passed. Independent review assigned. Check the broker HTTPS identity and the isolated peer regression. Web Agent Supabase dispatch must refuse unsafe settings.

- changes_requested — Round 1 on PR #386. Inherited evidence requests need dispatch checks after waits. Queue fix 1 after the shared adapters are ready in T143 and T144.

- changes_requested — Round 1 requested changes. Queue fix 1 behind T143, T144 and T145 for dedicated Agent fetch and evidence checks.

- changes_requested — Fix 1 assigned at 4371ad6. Use T143, T144 and T145 at web Agent dispatches. Test all inherited and direct pathways after waits.

- in_review — PR #386 at 82d31d6. Hosted run 51873651008 passed. Independent review assigned. Verify broker HTTPS and coverage of direct and inherited Agent dispatches, including after waits.

- changes_requested — Round 2 on PR #386. Closure evidence pickers and approval actions still use unguarded reads. Prepare fix 2 with the necessary server call sites.

- changes_requested — Fix 2 assigned at 82d31d6. Extend verified reads to both closure pickers and administrator review evidence, including replacements.

- changes_requested — Fix 2 in progress. The proposal page opens the first evidence selection, so its server read also needs the verified transport. Keep standalone page reads unchanged.

- in_review — PR #386 at a602123. Hosted run 51881028244 passed. Independent review assigned. Verify closure and review evidence, pending decisions and active company checks in addition to all transport fixes.

- in_review — APPROVE. Hosted run 51881028244 passed. Round 3 approved. Broker TLS and Agent Supabase protections extend to proposal and approval evidence pages.

- done — PR #386 squash-merged at 1a7a359. Round 3 approved. Broker TLS and Agent Supabase protections extend to proposal and approval evidence pages.
