# M2-T123 Verify holder instruments around audited vault delivery

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T123-holder-instrument-client |
| Base | milestone/M2 |
| Depends on | T94, T108, T114, T115, T119 |
| Requirements | EQ-7, EQ-10, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Give T39 a server-only way to discover current instrument choices and retrieve one exact document version. Preserve the independent M1 vault authorization.

## Scope

Web server modules for holder instruments under apps/web/lib/equity, narrow reuse of T119 and the M1 vault client, tests and docs/holder-instrument-client.md. No worker, SQL, UI, cryptography, package API or grant changes.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Implement the T114 discovery and confirmation sequence in [the transport contract](../../holder-instrument-transport.md). Use the same original bearer, current workspace, exact grant, mapping and stakeholder throughout. Bind the selected reference to the original discovery without exposing private identifiers in browser links. Confirm the exact issuance, security, document and version before and immediately after M1 audited retrieval. Keep retrieved bytes private until all checks pass. Enforce bounds, deadlines, cancellation, no redirects and safe diagnostics. No service credential or broad ledger access.
- [ ] Test success and independent vault denial, unavailable audit, malformed and oversized receipts, multiple issuances pointing to the same version, swapped choice, grant or mapping replacement, changed session or workspace, revocation during retrieval, cancellation and timeout. Withhold bytes and sensitive fields on every failure. Document T39 server handoff, commit-only PostgREST and deployment prerequisites.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Separate the T114 server delivery checks from T39 holder and mapping pages.

- in_progress — Assigned the server-only T114 client and original-session M1 vault delivery checks.

- in_review — PR #203 at 6e2ebf0. Hosted run 49509777395 passed. Fresh independent review assigned.

- changes_requested — Round 1 requires a final session and workspace check after the last self-mapping lookup during discovery. Queued for fix 1.

- changes_requested — Fix 1 assigned on 6e2ebf0. Recheck original bearer and workspace at the end of discovery and test mid-lookup changes.

- in_review — PR #203 at 488b1eb. Hosted run 49514823031 passed. Independent review 2 assigned. Recheck terminal session and default workspace for discovery and delivery.

- in_review — APPROVE. Hosted run 49514823031 passed. Round 2 confirmed the original bearer and workspace after the last mapping lookup. T114 confirmations bracket the audited M1 vault retrieval.

- done — PR #203 squash-merged at f964324. Round 2 confirmed the original bearer and workspace after the last mapping lookup. T114 confirmations bracket the audited M1 vault retrieval.
