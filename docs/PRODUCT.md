# OpenCharter product requirements

This file is the source of truth for scope. Requirement IDs (for example `EQ-12`) are stable; task
files and pull requests cite them. Milestones in `ROADMAP.md` say when each is built.

## 1. Users and roles

Target company: a Delaware C-corp from pre-seed to Series A, about 1 to 40 people, with no in-house
counsel or CFO. One OpenCharter instance serves one company in the first version; the data model
still carries `company_id` everywhere so multi-company can follow.

| Role | Sees | May do | May not do |
| --- | --- | --- | --- |
| `admin` (founder) | Everything | Everything, including approvals, invitations and settings | n/a |
| `member` (team) | Assigned workspaces | View and edit in scope, request approvals | Approve corporate actions, open privileged spaces |
| `counsel` | Legal, Governance, Equity (read) | Review queue, redlines, templates, privileged notes, sign-off | See the fundraising CRM unless granted |
| `finance` (CPA, fractional CFO) | Compliance, Equity (read) | Filing tracker, document requests, sign-off | See privileged legal spaces |
| `advisor` (fundraising) | Fundraising | CRM, materials, data room preparation | See legal matters, change the ledger |
| `guest` (director, investor, signer) | Only what is shared with them | Sign, view shared documents and rooms | Anything else |

- **ROLE-1** Invite by email with a role and a set of workspace scopes; invitations expire and can be revoked.
- **ROLE-2** Each operator role has a paired workspace view: same record, operator-specific tools (queue, requests, sign-off).
- **ROLE-3** Permissions are enforced in the database with row-level security, not only in the UI.
- **ROLE-4** Privileged items (flagged by `counsel`) are visible to `counsel` and `admin` only, and excluded from sweeps, search and embeddings unless counsel opts in per item.
- **ROLE-5** Every access to a sensitive document and every permission change is written to the audit log.

## 2. Company record (core)

- **REC-1** Entity profile: jurisdiction, formation date, charter and bylaws versions, authorized shares by class, registered agent, officers and directors with role history.
- **REC-2** People and organizations directory shared by all modules (one profile per person or firm).
- **REC-3** Document vault with a folder taxonomy: formation, equity, financings, governance, contracts, IP, compliance, tax, audit, fundraising.
- **REC-4** Document versions, tags, full-text search and semantic search.
- **REC-5** AI extraction of parties, dates, amounts and key terms from uploaded documents. Extracted values are suggestions until a person confirms them.
- **REC-6** Event log: every change records actor, time, source document and before/after values. Views can be reproduced as of a past date.
- **REC-7** Obligations: deadline or recurring duty with owner, due date, status, source rule and closing evidence.
- **REC-8** Import: OCF package, bulk document upload, Google Drive folder, Carta mirror (see EQ-20).
- **REC-9** Export: OCF package, CSV, PDF minute book, zipped document archive with an index file.
- **REC-10** Links between records: document to transaction, transaction to approval, approval to signature envelope, obligation to evidence.

## 3. Equity workspace

- **EQ-1** Store stakeholders, stock classes, stock plans, vesting terms, valuations and transactions as OCF objects.
- **EQ-2** Validate against the official OCF JSON Schemas on every write and in CI.
- **EQ-3** Securities: common and preferred stock, options, RSAs, warrants, SAFEs, convertible notes.
- **EQ-4** Transactions: issuance, exercise, transfer, cancellation, repurchase, conversion, vesting start and acceleration.
- **EQ-5** Each transaction links to its instrument (document) and its approving consent; missing links are flagged.
- **EQ-6** Equity plans: pool size, remaining balance, plan amendments.
- **EQ-7** Grants: vesting schedules with cliffs and acceleration, grant packet generation, send for signature, 83(b) reminder for restricted stock.
- **EQ-8** Checks: authorized-share limits, pool overdraw, option grant without a 409A valuation in the last 12 months, transaction without approval.
- **EQ-9** Cap table views: by stakeholder, by class, fully diluted, as of any date.
- **EQ-10** Stakeholder view: a holder sees only their own holdings, vesting and documents.
- **EQ-11** Completed financings are recorded (instrument, investors, amounts, dates). OpenCharter does not run closings.

Simulator:

- **EQ-12** Deterministic engine for: SAFE conversion (pre-money and post-money, valuation cap, discount, MFN), convertible note conversion with interest, option pool top-up (pre- or post-money), priced round issuance, pro rata participation, liquidation waterfall (non-participating and participating preferred, seniority, caps).
- **EQ-13** Interactive controls for round size, pre- or post-money valuation, pool percentage and investor allocations, showing ownership before and after per stakeholder and per class.
- **EQ-14** Natural-language front end: the agent converts a question into engine inputs, shows the inputs for confirmation, and explains the output. The model never performs the arithmetic.
- **EQ-15** Save, name, duplicate and compare scenarios side by side. Share a read-only scenario link.
- **EQ-16** Scenarios never write to the ledger.
- **EQ-17** Golden test cases for the engine with hand-verified expected outputs, including published worked examples of post-money SAFE conversion.

Carta mode:

- **EQ-20** Read-only mirror through the official Carta MCP server using the user's own Carta login (OAuth). Carta remains the ledger of record.
- **EQ-21** Mirrored data is mapped to OCF objects and marked as external; it cannot be edited in OpenCharter.
- **EQ-22** Simulator, governance links and sweeps work on mirrored data.
- **EQ-23** Reconciliation report: mirrored holdings versus the documents in the vault.
- **EQ-24** The mirror is optional and degrades gracefully; OCF or spreadsheet import is the fallback.

## 4. Legal workspace (company and counsel)

- **LEG-1** Matters: a thread per legal question or project with status, owner, participants, documents and a decision log.
- **LEG-2** Review queue: items drafted by the company or the agent that need counsel. Counsel can approve, redline or reject; the sign-off is stored with name, role and time.
- **LEG-3** Templates: NDA, offer letter, invention assignment, advisor agreement, consulting agreement, board consent, stockholder consent, option grant packet. Shipped templates are plain starting points with a clear "have counsel review" notice.
- **LEG-4** Counsel can replace any template with the firm's own and maintain a clause library.
- **LEG-5** Contract library: extract renewal date, notice period, assignment, change of control, exclusivity, liability cap; feed renewals and notices into obligations.
- **LEG-6** IP coverage report: every founder, employee, contractor and advisor mapped to a signed assignment; gaps listed.
- **LEG-7** Privileged space (see ROLE-4).
- **LEG-8** Requests in both directions ("please provide", "please review") with due dates and status.
- **LEG-9** Document audit on demand: the agent checks a document set for missing signatures, inconsistent terms and missing counterparts, and files findings to the review queue.

## 5. Compliance workspace (company, CPA and counsel)

- **CMP-1** Obligation engine: rules create obligations from recorded facts and from the calendar.
- **CMP-2** Rule packs are versioned, human-readable files in `rules/`, grouped by jurisdiction. Each rule has an id, trigger, deadline logic, responsible role, description, legal source citation with URL, and a last-reviewed date.
- **CMP-3** First rule pack (US federal and Delaware):
  - First sale of securities recorded: Form D due 15 days after the first sale.
  - Investor state of residence recorded: state notice filing to review.
  - Restricted stock issued subject to vesting: 83(b) election due 30 days after issuance, filed by the individual.
  - Option grant drafted: require a 409A valuation dated within 12 months and no later material event.
  - Annual: Delaware annual report and franchise tax due March 1, with the assumed-par-value calculation shown.
  - New work state appears in people records: foreign qualification to review.
  - Annual: board and stockholder annual actions to review.
- **CMP-4** Filing tracker: preparer, reviewer, filer, status, due date, filed date, receipt.
- **CMP-5** Evidence vault: receipts and confirmations attached to the obligation they close.
- **CMP-6** Reports: point-in-time compliance report and diligence readiness report, as PDF.
- **CMP-7** Request-and-deliver channel with the CPA for tax returns, 409A reports and audit materials.
- **CMP-8** Every obligation shown in the UI names its rule, the rule's source and its last-reviewed date.
- **CMP-9** OpenCharter never files anything. It prepares, reminds and records.

## 6. Governance workspace

- **GOV-1** Board: directors, terms, committees, observers. Stockholders and voting power computed from the ledger.
- **GOV-2** Consents: board and stockholder written consents drafted from templates, with required thresholds computed from the ledger and shown before sending.
- **GOV-3** Consent signature collection through the signing service; a fully signed consent becomes an approval record.
- **GOV-4** Meetings: agenda, board pack assembled from the record, minutes drafted from notes and approved.
- **GOV-5** Minute book: chronological, each entry linked to the ledger events it authorized; exportable as one PDF.
- **GOV-6** Rights register: information rights, pro rata, ROFR and co-sale, protective provisions, MFN, board seats; each with trigger and next due date, extracted from financing documents and confirmed by a person.
- **GOV-7** Approval trace report: the approval behind every outstanding security, with gaps listed.
- **GOV-8** Guest portal for directors and stockholders to sign and to read what is shared with them.

## 7. Fundraising workspace

In scope: preparation, investor intelligence, CRM, sharing and analytics.
Out of scope by decision: pooling vehicles, round building, closing mechanics, funds movement,
post-close filings.

- **FR-1** Materials: deck, one-pager, memo, FAQ, metrics sheet, with versions.
- **FR-2** Agent help to draft, critique and tailor materials to a named investor.
- **FR-3** Investor search over the open investor database by stage, sector, geography, check size and type.
- **FR-4** Investor profiles: open record plus private notes, email history, meetings, shared documents.
- **FR-5** Investor groups: saved lists by thesis, tier or round.
- **FR-6** Fit score with stated reasons; the founder can override it.
- **FR-7** CRM pipeline for outreach targets and existing investors: stages, owner, next step, reminders.
- **FR-8** Per-investor timeline: emails, meetings, deck views, documents shared, notes.
- **FR-9** Existing-investor view: holdings from the ledger, rights from the rights register, update history.
- **FR-10** Gmail (via MCP): read inbound mail matching known investors or a chosen label; attach to profiles; draft replies and updates as Gmail drafts. The founder sends.
- **FR-11** Google Calendar (via MCP): propose times, create events after approval, log meetings to the timeline.
- **FR-12** LinkedIn data export upload (the user's own export ZIP or CSV files): parse connections, match to investor firms, partners and portfolio founders, show warm-introduction paths, draft the introduction request.
- **FR-13** Data rooms built from vault folders; they stay current as documents change.
- **FR-14** Room access: per-viewer invitation, email verification, optional NDA gate, expiry, revocation.
- **FR-15** Dynamic watermark on every page (viewer email, date and time) burned into the rendered page image.
- **FR-16** Download controls and a diligence checklist mapped to documents.
- **FR-17** Deck and document links: one unique link per recipient.
- **FR-18** Analytics per link and per viewer: first and last view, visits, total time, time per slide, completion, new viewers on a forwarded link, device type, coarse location.
- **FR-19** Signals pushed to the CRM: repeat views, long dwell on specific slides, additional viewers from the same firm.
- **FR-20** Viewer notice on every shared link stating that views are logged; tracking level configurable; IP addresses truncated before storage.
- **FR-21** Outreach discipline: no bulk sending; per-investor relationship notes; counsel can be granted visibility.

## 8. Signing and sending

- **SIG-1** Envelopes: one or more PDFs, ordered or parallel signers, fields for signature, initials, date, text, checkbox.
- **SIG-2** Signers need no account: emailed link plus one-time code; mobile-friendly.
- **SIG-3** Explicit consent to sign electronically is captured before signing.
- **SIG-4** Documents encrypted at rest with per-company keys; envelope contents encrypted with a per-envelope key.
- **SIG-5** Optional sealed mode per envelope: content encrypted with a key the server never stores; the agent cannot read it.
- **SIG-6** Completed PDF carries a digital seal from the instance certificate; companies may install their own certificate.
- **SIG-7** Hash-chained audit trail of every send, view, consent and signature; certificate of completion with signer identity, timestamps, IP addresses and document hashes.
- **SIG-8** Linked records: a signed consent closes its approval; a signed grant proposes its ledger transaction.
- **SIG-9** Secure send: the same encrypted delivery and tracking for documents that need no signature.
- **SIG-10** Signing provider adapter interface so an external provider can be plugged in later.

## 9. Open investor database

- **INV-1** Lives in `data/investors/`, versioned with the code; structure defined in `data/investors/README.md`.
- **INV-2** Entities: firms, people, funds, programs (accelerators, fellowships), grants.
- **INV-3** One JSON file per entity, validated in CI.
- **INV-4** Provenance on every substantive field: source URL and retrieval date.
- **INV-5** Privacy: professional information only; no personal email, phone or home address; removal process and suppression list.
- **INV-6** Seeded into the instance on install; private CRM data never flows back to the repository.
- **INV-7** No real records are added during the build; population is a separate, later effort.

## 10. Agent

- **AG-1** Assistant mode: answers from the record with citations to documents and ledger lines; says when the record is incomplete.
- **AG-2** Skills: draft from templates, extract terms, reconcile ledger and documents, run simulations, assemble data rooms and board packs, draft emails, propose meeting times, research investors from the open database and public web pages.
- **AG-3** Sweeps, each on a schedule and on relevant events:
  - Compliance: approaching or missed deadlines.
  - Record integrity: securities without approvals, unsigned documents, ledger and instrument mismatches.
  - Document audit: missing IP assignments, expiring contracts, inconsistent terms.
  - Governance: consents awaiting signature, overdue minutes, investor rights coming due.
  - Legal coordination: stalled review items and unanswered requests.
  - Fundraising: unanswered investor emails, deck-view signals, stale pipeline stages, warm-introduction paths.
- **AG-4** Findings land in the inbox of the relevant workspace with evidence, deadline, severity and a proposed next step. Duplicate findings are merged, and dismissed findings stay dismissed until facts change.
- **AG-5** Approvals inbox: every proposed effectful action shows inputs, effect and evidence; approve, edit or reject.
- **AG-6** Action tiers: read (free), draft (free), effectful (approval required). Effectful covers anything that leaves the system or changes the ledger, an approval, a filing status or a permission.
- **AG-7** Model-agnostic: provider and model set by configuration; per-task model overrides; spend ceiling.
- **AG-8** Evaluation suite: cap table questions, extraction samples, rule triggers, prompt-injection cases. Must pass before a prompt or default-model change merges.
- **AG-9** Full audit trail of agent runs: inputs, tools called, outputs, approver.
- **AG-10** Sweeps can be paused, rescheduled and scoped per workspace by an admin.

## 11. Integrations

| ID | Integration | Method | Direction |
| --- | --- | --- | --- |
| INT-1 | Carta | Official MCP server (OAuth) | Read |
| INT-2 | OCF | File package | Import and export |
| INT-3 | Gmail | Google Workspace MCP server | Read, create drafts |
| INT-4 | Google Calendar | Google Workspace MCP server | Read, create after approval |
| INT-5 | Google Drive | Google Workspace MCP server | Read (import) |
| INT-6 | LinkedIn | Data export upload | Import |
| INT-7 | Model providers | LangChain chat models | Call |
| INT-8 | Email delivery | SMTP | Send |

- **INT-9** Every connector has a recorded-fixture test and can be disabled without breaking the app.

## 12. Administration and deployment

- **ADM-1** Setup wizard: Supabase credentials, model provider and key, SMTP; runs migrations; seeds the investor database.
- **ADM-2** All secrets via environment variables.
- **ADM-3** Docker Compose deployment and a documented Vercel plus hosted Supabase plus worker deployment.
- **ADM-4** Backup and restore procedure for database and storage, tested.
- **ADM-5** Versioned migrations and a changelog.
- **ADM-6** Demo mode with a seeded fictional company ("Lumen Labs, Inc.") covering every workspace.
- **ADM-7** A deployment security checklist shown in the admin area until completed.

## 13. Explicit non-goals

- Legal, tax or investment advice.
- Filing with any government system.
- Holding or moving money; accreditation verification; broker activity.
- Acting as transfer agent or ledger of record for regulated offerings.
- Pooling vehicles, round building, closings and post-close filings.
- A hosted multi-tenant service operated by the project.
- A multi-client dashboard for operators.
