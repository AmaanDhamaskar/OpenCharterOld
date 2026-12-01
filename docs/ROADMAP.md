# OpenCharter roadmap

Milestones are built in order. Each has seed tasks (the orchestrator refines them into task files),
the requirement IDs it covers from `PRODUCT.md`, and an exit test that must pass before the next
milestone starts.

Owner checkpoints are marked **[owner review]**. The orchestrator opens a pull request to `main`,
writes `docs/reviews/M<n>.md`, and follows the autonomy setting in `docs/tasks/STATUS.md`.

## M0 Foundation **[owner review]**

Covers: ROLE-1 to ROLE-5, ADM-2, ADM-6 (skeleton).

Seed tasks:

1. Workspace scaffolding: pnpm, Turborepo, TypeScript strict, ESLint, Prettier, Vitest, Playwright; all commands in `AGENTS.md` section 5 work.
2. Record current stable versions of Next.js, Supabase tooling, LangChain and LangGraph in `docs/decisions/0002-versions.md`.
3. Supabase project structure, local stack, first migration: `companies`, `memberships`, `invitations`, `audit_log`, `events`, helper functions.
4. RLS policies and the role test harness (every table, every role, every operation).
5. Authentication, invitation flow, role and scope assignment.
6. `packages/ui`: tokens, themes, the M0 component set from `DESIGN.md`.
7. App shell: sidebar, toolbar, command palette, empty workspaces, settings.
8. `packages/core`: domain types, Zod schemas, permission model.
9. Encryption key module: master key loading, company key wrap and unwrap, tests.
10. CI: lint, typecheck, unit, database tests, investor database validation, secret scan, licence check.
11. Demo company seed (fictional "Lumen Labs, Inc.") with users for every role.
12. Add licence files once `docs/decisions/0001-licences.md` is confirmed.

Exit test: role tests prove that each role can reach exactly its scope; a fresh clone runs with `pnpm install && pnpm dev` against local Supabase; CI is green.

## M1 Record and vault

Covers: REC-1 to REC-7, REC-10.

Seed tasks: entity profile; people and organizations; document upload, storage encryption and versions; folder taxonomy and tags; text extraction and conversion in the worker; full-text and semantic search; extraction suggestions with source spans and a confirmation UI; event log and point-in-time reads; obligations table and basic list; record links.

Exit test: upload a signed document for the demo company, confirm extracted terms, and trace each confirmed value back to its place in the file. Privileged documents are invisible to other roles and to search.

## M2 Equity

Covers: EQ-1 to EQ-17, REC-8 (OCF), REC-9 (OCF, CSV).

Seed tasks: vendor OCF schemas at a pinned tag; OCF object store and validation; transaction entry forms; cap table builder and views; plans and grants; checks; OCF import and export; equity engine functions; golden cases; simulator UI; scenario save, compare and share; stakeholder view.

Exit test: all golden cases pass; a demo-company OCF export validates against the official schemas and re-imports without loss; the simulator reproduces the golden post-money SAFE conversion example in the UI.

## M3 Agent core **[owner review]**

Covers: AG-1, AG-2 (first skills), AG-4 to AG-7, AG-9; first two sweeps of AG-3.

Seed tasks: model adapter and configuration; worker, queue and scheduler; LangGraph assistant with read and draft tools; citations; agent panel with streaming; `agent_actions` and the approvals inbox; effectful tool wrapper with authority re-check; findings and workspace inboxes; record-integrity sweep; compliance sweep skeleton over existing obligations; untrusted-content handling; spend accounting and ceiling; evaluation harness with injection cases.

Exit test: an approved action executes exactly once; an unapproved, rejected or expired action cannot execute even when called directly; the assistant answers a cap table question with a correct citation; the injection evals pass.

## M4 Signing **[owner review]**

Covers: SIG-1 to SIG-10.

Seed tasks: envelope model; field placement UI; recipient flow with email code and consent; per-envelope encryption; sealed mode; PDF sealing with the instance certificate; hash-chained events; certificate of completion; secure send; provider adapter; links to approvals and proposed ledger transactions.

Exit test: a consent signed by two demo directors closes its approval; the exported PDF verifies; altering a stored event breaks chain verification; a sealed envelope's content is unreadable with database and master key alone.

## M5 Governance and legal

Covers: GOV-1 to GOV-8, LEG-1 to LEG-9.

Seed tasks: board and stockholder registers; consent drafting with thresholds; meetings and minutes; minute book and PDF export; rights register with extraction; approval trace; guest portal; matters; review queue and sign-off; templates and clause library; contract terms extraction; IP coverage report; privileged space; requests; document audit skill; governance and legal-coordination sweeps.

Exit test: the approval trace covers every security of the demo company and lists the seeded gaps; counsel signs off a review item and the record shows who and when.

## M6 Compliance

Covers: CMP-1 to CMP-9, REC-9 (minute book and archive).

Seed tasks: rule-pack format and loader; obligation engine; the first US federal and Delaware pack with sources; filing tracker; evidence vault; reports; CPA request channel; full compliance sweep; document-audit sweep.

Exit test: every rule fires on its trigger fact in tests and does not fire without it; each obligation in the UI shows its rule, source and last-reviewed date; reports export as PDF.

## M7 Fundraising

Covers: FR-1 to FR-9, FR-13 to FR-21, INV-1 to INV-7.

Seed tasks: investor database loader and seeder; search and profiles; groups and fit reasons; CRM pipeline and timeline; materials; page rendering and watermarking; share links and viewer; analytics events and aggregates; signals to the CRM; data rooms from vault folders; access controls and NDA gate; viewer notice and retention purge; fundraising sweep (without email).

Exit test: a deck shared to a test viewer records per-slide time and shows it on the investor timeline; the watermark is present in the rendered image; a revoked link stops working immediately.

## M8 Integrations

Covers: INT-1 to INT-9, FR-10 to FR-12, EQ-20 to EQ-24.

Seed tasks: integration token storage; Google Workspace MCP client; Gmail read by label and sender match, attach to profiles, create drafts; Calendar propose and create after approval; Drive import; Carta MCP client, mapping to OCF, mirror mode and reconciliation; LinkedIn export parser and warm-introduction paths; email-aware fundraising sweep; setup documentation for each connector.

Exit test: each connector passes its recorded-fixture tests and one live check with the owner's test accounts; disabling any connector leaves the rest of the app working.

## M9 Hardening and release

Covers: ADM-1, ADM-3 to ADM-7, AG-8, AG-10, REC-9.

Seed tasks: setup wizard; Docker Compose; deployment guides; backup and restore test; key rotation procedure; security review against `SECURITY.md`; accessibility pass; performance pass; user documentation; Stageshow illustrations for README and onboarding; changelog; release checklist.

Exit test: a person who has never seen the repository deploys a working instance from the README alone and completes the demo walkthrough.

## After M9 (not planned)

Investor database population, more jurisdictions, multi-company instances, operator dashboards, SSO.
