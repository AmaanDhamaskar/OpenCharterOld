# Build status

Updated by the orchestrator at every state change. A new session reads this first.

Follow [the owner's autonomous build instructions](../agents/AUTONOMOUS.md) on every resume.

## Settings

| Setting | Value |
| --- | --- |
| autonomy | `autonomous` |
| owner-review milestones | M0, M3, M4 |
| max parallel executors | 4 |
| evaluation spend limit per milestone (USD) | 10 |
| local Supabase available | Yes for database tests. Docker 29.9.2, Supabase CLI 3.5.0, official Postgres 17.12.0.006. T03 migration and role suite passed on local Supabase; fixtures rolled back. Auth, REST and Mailpit each returned HTTP 200 through their local endpoints. |

## Resume checkpoint

M2 Equity starts from main at 236df73 after the [M1 review](../reviews/M1.md) and [PR #97](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/97). Use the [milestone folder convention](../agents/ORCHESTRATION.md#3-task-files) for each new task, including fixes. The unit suite verifies every task file and ledger link.

The GitHub repository for this build is AmaanDhamaskar/OpenCharterOld. Local snapshots and published commits can have different commit IDs. Verify tree IDs and publish through the GitHub connector with expected branch heads. Do not touch the original Supabase project named stack. Use the development project opencharter on ports 54821/54822/54824/54825 only for approved migrations. Use isolated projects for task verification. Serialize browser builds on this host.

M2 arithmetic belongs only in packages/equity. Validate each stored OCF payload against pinned official schemas. No change to a ledger or sharing without recorded approval and a fresh authority check. No live models, real data, real signing or external delivery. Reserve migration work for one task at a time.

## Current state

| Field | Value |
| --- | --- |
| Current milestone | M2 Equity (opened) |
| Milestone branch | `milestone/M2` |
| Last milestone review | [M1](../reviews/M1.md) · [PR #97](https://github.com/AmaanDhamaskar/OpenCharterOld/pull/97) |

## Tasks

Create each task from [the template](TEMPLATE.md) in its milestone folder using `docs/tasks/M<n>/M<n>-T<nn>-<slug>.md`. Link it here with a relative path such as `M1/M1-T01-vault-schema.md`.

### M0 Foundation (merged)

| Task | Title | State | Branch | Review rounds | Notes |
| --- | --- | --- | --- | --- | --- |
| [M0-T01](M0/M0-T01-workspace.md) | Workspace toolchain and runnable web and worker | done | `task/M0-T01-workspace` | 2 | PR #4 squash-merged after round 2 approval. |
| [M0-T02](M0/M0-T02-licences.md) | Distribute the accepted licence texts | done | `task/M0-T02-licences` | 1 | PR #1 squash-merged after publisher checks and integrated scaffold checks. |
| [M0-T03](M0/M0-T03-tenancy.md) | Tenant tables, audited role policies and database role tests | done | `task/M0-T03-tenancy` | 4 | PR #5 squash-merged with the reviewed T11 client preserved. Four rounds include the split and final verification. |
| [M0-T04](M0/M0-T04-keys.md) | Company data key wrapping | done | `task/M0-T04-keys` | 1 | PR #2 squash-merged. Combined 86 unit tests passed after resolving generated lockfile. |
| [M0-T05](M0/M0-T05-roles.md) | Role and workspace domain model | done | `task/M0-T05-roles` | 1 | PR #3 squash-merged after approval and frozen integration checks. |
| [M0-T06](M0/M0-T06-ui.md) | Accessible foundation components | done | `task/M0-T06-ui` | 4 | PR #7 squash-merged with the separately approved T12 drawer fix. T08 owns integration into the application. |
| [M0-T07](M0/M0-T07-auth.md) | Authenticated invitation and membership flow | done | `task/M0-T07-auth` | 4 | PR #10 squash-merged after independent verification of the separately reviewed T15 fix. T16 will restrict local development ports. |
| [M0-T08](M0/M0-T08-shell.md) | Application shell and scoped workspaces | done | `task/M0-T08-shell` | 2 | PR #9 squash-merged with T07. Hosted run 49029760560 passed, as did 40 local browser checks and 14 production browser scenarios. |
| [M0-T09](M0/M0-T09-seed.md) | Fictional demo company and role fixtures | done | `task/M0-T09-seed` | 3 | PR #8 squash-merged after round 3 approval. All five demo roles verified against the integrated local app. T08 owns the separate browser fixture name collision. |
| [M0-T10](M0/M0-T10-ci.md) | Continuous verification | done | `task/M0-T10-ci` | 1 | PR #6 squash-merged after hosted run 49024566266 passed all jobs. Keep the auth MIT-0 integration and inspect CI again on the combined milestone. |
| [M0-T11](M0/M0-T11-test-connection.md) | Environment-only test database connection | done | `task/M0-T11-test-connection` | 1 | PR #11 squash-merged. Preserve this client and its 42 regressions when reconciling PR #5. |
| [M0-T12](M0/M0-T12-drawer-focus.md) | Focus recovery across navigation breakpoints | done | `task/M0-T12-drawer-focus` | 1 | PR #12 squash-merged into the T06 UI branch after independent approval. Its final integration into M0 goes through PR #7. |
| [M0-T13](M0/M0-T13-select-keyboard.md) | Reliable keyboard selection in the form controls suite | done | `task/M0-T13-select-keyboard` | 1 | PR #13 squash-merged. Rerun hosted CI with the keyboard focus assertions. |
| [M0-T14](M0/M0-T14-toast-focus.md) | Keyboard focus through popover and toast dismissal | done | `task/M0-T14-toast-focus` | 1 | PR #14 squash-merged. The reviewed keyboard paths now wait for focus without sleeps or retries. |
| [M0-T15](M0/M0-T15-confirmation.md) | Require verified invitation recipients | done | `task/M0-T15-confirmation` | 1 | PR #15 squash-merged into the authentication branch. T07 must pass combined independent review before integration. |
| [M0-T16](M0/M0-T16-loopback.md) | Restrict development Supabase services to loopback | done | `task/M0-T16-loopback` | 2 | PR #16 squash-merged after round 2 approval. The local launcher protects all four published ports and retained volumes. |
| [M0-T17](M0/M0-T17-session-company.md) | Scope session membership queries to one company | done | `task/M0-T17-session-company` | 1 | PR #18 squash-merged. Audit finding 1 is addressed. Recheck the anonymous EXECUTE privilege in the integrated milestone. |
| [M0-T18](M0/M0-T18-drawer-tab.md) | Preserve keyboard progress after compact drawer navigation | done | `task/M0-T18-drawer-tab` | 1 | PR #17 squash-merged after independent review. Repeat the complete integrated suite after the access changes. |
| [M0-T19](M0/M0-T19-enrollment.md) | Verify credential ownership across invitation enrollment | done | `task/M0-T19-enrollment` | 1 | PR #19 squash-merged after independent verification of PKCE invitation enrollment. T20 remains required for ordinary signup. |
| [M0-T20](M0/M0-T20-first-confirmation.md) | Protect credential ownership at first email confirmation | done | `task/M0-T20-first-confirmation` | 1 | PR #20 squash-merged. First confirmation now clears the pre-verification password. Check the deployed Auth version and existing identities before admitting users. |

### M1 Record and vault (merged)

| Task | Title | State | Branch | Review rounds | Notes |
| --- | --- | --- | --- | --- | --- |
| [M1-T01](M1/M1-T01-vault-schema.md) | Vault metadata, versions and wrapped company key storage | done | `task/M1-T01-vault-schema` | 1 | PR #25 squash-merged. All three tables passed independent RLS review and the full hosted migration sequence. |
| [M1-T02](M1/M1-T02-vault-crypto.md) | Authenticated encryption for document versions and derivatives | done | `task/M1-T02-vault-crypto` | 2 | PR #22 squash-merged. Round 2 verified native byte lengths, including the 8 MiB boundary. T27 tracks the existing key wrapper. |
| [M1-T03](M1/M1-T03-record-domain.md) | Company profile and shared directory schemas | done | `task/M1-T03-record-domain` | 1 | PR #23 squash-merged. Use the approved schemas and event conventions for T10. |
| [M1-T04](M1/M1-T04-term-proposals.md) | Source-bound extraction suggestions and model validation | done | `task/M1-T04-term-proposals` | 5 | PR #24 squash-merged. Draft extraction and the injected adapter enforce exact source spans. No proposal is a confirmed value. T50 can validate stored payloads. |
| [M1-T05](M1/M1-T05-vault-writes.md) | Atomic document and version writes | done | `task/M1-T05-vault-writes` | 2 | PR #31 squash-merged. Round 2 verified authorization before locking. Concurrent initializers converge on one key. Denied appends return the missing-document error while the row stays locked. |
| [M1-T06](M1/M1-T06-vault-reads.md) | Authorize and audit sensitive content reads | done | `task/M1-T06-vault-reads` | 1 | PR #34 squash-merged. Sensitive retrieval and its audit insert are atomic. The worker can no longer enumerate or insert audit records directly. |
| [M1-T07](M1/M1-T07-worker-boundary.md) | Authenticated web-to-worker vault transport | done | `task/M1-T07-worker-boundary` | 2 | PR #32 squash-merged. The worker verifies the user and company before dispatch. The response deadline now extends through pending writes. |
| [M1-T08](M1/M1-T08-safe-conversion.md) | Isolated file inspection, text extraction and conversion | done | `task/M1-T08-safe-conversion` | 6 | PR #37 squash-merged. PDF, DOCX and PPTX accepted under the documented restrictions. XLSX remains excluded after Calc failed under the same isolation limits. No OCR. |
| [M1-T09](M1/M1-T09-vault-service.md) | Worker encryption, storage and audited version retrieval | done | `task/M1-T09-vault-service` | 4 | PR #57 squash-merged. Authenticated uploads, audited downloads and metadata edits registered. Use the optional abort signal on T12 conversion. |
| [M1-T10](M1/M1-T10-record-tables.md) | Company profiles and role history persistence | done | `task/M1-T10-record-tables` | 1 | PR #39 squash-merged. Company profiles use tenant directory references and only eligible Record document versions. T37 follows for appointments. |
| [M1-T11](M1/M1-T11-analysis-jobs.md) | Durable extraction jobs and encrypted results | done | `task/M1-T11-analysis-jobs` | 2 | PR #44 squash-merged. The durable queue excludes privileged versions. T44 owns the next migration, then T38 completes encrypted publication. |
| [M1-T12](M1/M1-T12-analysis-worker.md) | Process version jobs and store source-bound suggestions | done | `task/M1-T12-analysis-worker` | 1 | PR #74 squash-merged. The callable loop is approved. T65 will enable it for a configured company after health isolation. |
| [M1-T13](M1/M1-T13-confirmed-terms.md) | Verified term decisions and immutable provenance | done | `task/M1-T13-confirmed-terms` | 1 | PR #52 squash-merged. T39 owns authorized historical reads. T14 verifies and seals each proposal with its decision and original citation. |
| [M1-T14](M1/M1-T14-term-service.md) | Audited page retrieval and term review operations | done | `task/M1-T14-term-service` | 1 | PR #76 squash-merged. T17 will exercise the review flow, including exact version and submission binding, in the browser. |
| [M1-T15](M1/M1-T15-vault-search.md) | Authorized full-text and semantic document search | done | `task/M1-T15-vault-search` | 1 | PR #77 squash-merged. T70 resolves the scoped version path. T18 orders matches across loaded two-document windows and shows when the search can continue. |
| [M1-T16](M1/M1-T16-vault-ui.md) | Vault browsing, upload and version history | done | `task/M1-T16-vault-ui` | 2 | PR #82 squash-merged. Round 2 approved. Vault users can create documents and append versions with explicit scope and privilege controls. |
| [M1-T17](M1/M1-T17-review-ui.md) | Review document suggestions alongside their sources | done | `task/M1-T17-review-ui` | 6 | PR #90 squash-merged. Exact-version review, explicit decisions and citation navigation verified. The remaining focus note is a documentation clarification. |
| [M1-T18](M1/M1-T18-search-ui.md) | Document search and source navigation | done | `task/M1-T18-search-ui` | 1 | PR #94 squash-merged. Verified session-bound search, window ranking and source navigation. Revisit the initial Auth lookup deadline during M9 hardening. |
| [M1-T19](M1/M1-T19-record-ui.md) | Company profile, directory and leadership history | done | `task/M1-T19-record-ui` | 2 | PR #87 squash-merged. The profile links current directory, leadership and exact charter and bylaws versions. Authorized shares await M2 OCF records. |
| [M1-T20](M1/M1-T20-obligations-links.md) | Obligation tracking and tenant-safe record links | done | `task/M1-T20-obligations-links` | 1 | PR #58 squash-merged. T54 implements authenticated server operations for T21. T22 uses the audited evidence and event contract. |
| [M1-T21](M1/M1-T21-obligation-ui.md) | Scoped obligations and evidence navigation | done | `task/M1-T21-obligation-ui` | 2 | PR #91 squash-merged. Round 2 approved. Compliance tracks manual obligations and links exact completion evidence under current authority. |
| [M1-T22](M1/M1-T22-record-history.md) | Point-in-time record reconstruction and event timeline | done | `task/M1-T22-record-history` | 3 | PR #95 squash-merged. Timeline verified with current permissions, UTC boundaries, affected record IDs and exact cited versions. Both earlier review rounds are resolved. |
| [M1-T23](M1/M1-T23-vault-exit.md) | Reproducible Lumen Labs record and vault walkthrough | done | `task/M1-T23-vault-exit` | 1 | PR #96 squash-merged. Signed fictional agreement, eight citations, privileged search exclusion, historical decisions and closing evidence verified. The milestone review repeats the walkthrough from a clean checkout. |
| [M1-T24](M1/M1-T24-document-tags.md) | Scoped document tags and metadata editing | done | `task/M1-T24-document-tags` | 1 | PR #36 squash-merged. Tags follow document visibility. Metadata edits compare both head and revision before writing an event. |
| [M1-T25](M1/M1-T25-converter-sandbox.md) | Isolated process for document conversion | done | `task/M1-T25-converter-sandbox` | 2 | PR #29 squash-merged. Fresh reviewer verified aggregate limits, cleanup and pre-launch guards. Consider numeric PID sorting in future test maintenance. T08 supplies the parser. |
| [M1-T26](M1/M1-T26-directory-storage.md) | People and organizations in the shared directory | done | `task/M1-T26-directory-storage` | 2 | PR #26 squash-merged. Round 2 verified Unicode 15.1 and RLS protections. Service-role direct reads and inserts on events are revoked. |
| [M1-T27](M1/M1-T27-key-input.md) | Validate company-key input lengths consistently | done | `task/M1-T27-key-input` | 1 | PR #28 squash-merged. The M0 wrapper and document API now share private native byte validation. M0 format compatibility verified. |
| [M1-T28](M1/M1-T28-vault-client.md) | Server-side vault client for the web app | done | `task/M1-T28-vault-client` | 3 | PR #27 squash-merged. Round 3 verified fresh membership and expiry checks, uncached transport and rejection of compressed responses. |
| [M1-T29](M1/M1-T29-scalar-citations.md) | Recognize complete date and amount citations | done | `task/M1-T29-scalar-citations` | 12 | PR #30 squash-merged into PR #24. Combined verification remains on M1-T04. |
| [M1-T30](M1/M1-T30-passage-ranking.md) | Offline ranking for authorized document passages | done | `task/M1-T30-passage-ranking` | 2 | PR #33 squash-merged. The offline ranker covers four English concepts. T15 still owns authorization, auditing and search integration. |
| [M1-T31](M1/M1-T31-service-rpc.md) | Private worker client for scoped vault procedures | done | `task/M1-T31-service-rpc` | 3 | PR #35 squash-merged. T34 supplies download receipts, T35 the metadata operation. T09 registers the handlers. |
| [M1-T32](M1/M1-T32-directory-ui.md) | People and organization directory in the Record workspace | done | `task/M1-T32-directory-ui` | 3 | PR #45 squash-merged. T46 and T19 consume the directory. T55 preserves both Record actions. |
| [M1-T33](M1/M1-T33-scalar-punctuation.md) | Consistent punctuation in monetary scales and range connectors | done | `task/M1-T33-scalar-punctuation` | 4 | PR #38 squash-merged into PR #30. Combined verification remains on M1-T29. |
| [M1-T34](M1/M1-T34-vault-download.md) | Authenticated original version download handler | done | `task/M1-T34-vault-download` | 1 | PR #43 squash-merged. T09 registers the handler. T40 covers provisional key cleanup. |
| [M1-T35](M1/M1-T35-vault-catalog.md) | Document metadata worker handler | done | `task/M1-T35-vault-catalog` | 2 | PR #42 squash-merged. Scoped catalog updates are ready for T09 registration. T16 will use the documented payload. |
| [M1-T36](M1/M1-T36-directory-length.md) | Align directory input length with SQL and documentation | done | `task/M1-T36-directory-length` | 1 | PR #40 squash-merged. The editable schemas enforce 1,024 UTF-16 units before normalization and 200 code points after. |
| [M1-T37](M1/M1-T37-leadership-history.md) | Dated officer and director appointments | done | `task/M1-T37-leadership-history` | 1 | PR #41 squash-merged. Independent review confirmed tenant-qualified people, inclusive dates, stale checks and replayable evidence. |
| [M1-T38](M1/M1-T38-extraction-results.md) | Authorize processing and seal immutable extraction results | done | `task/M1-T38-extraction-results` | 1 | PR #50 squash-merged. I ran the recommended two-session replay in disposable PostgreSQL 17.12. The second completion waited for the first transaction, verified by pg_blocking_pids. Both receipts matched and exactly one result and event committed. |
| [M1-T39](M1/M1-T39-extraction-reads.md) | Audited extraction reads and authorized search candidates | done | `task/M1-T39-extraction-reads` | 1 | PR #55 squash-merged. T53 supplies the RPC client and updates the transport owner in docs/extraction-reads.md. |
| [M1-T40](M1/M1-T40-unwrap-cleanup.md) | Clear provisional company key material | done | `task/M1-T40-unwrap-cleanup` | 1 | PR #46 squash-merged. Provisional company keys are cleared before returning control to the caller. T43 can proceed. |
| [M1-T41](M1/M1-T41-vault-listing.md) | User-scoped vault and version queries | done | `task/M1-T41-vault-listing` | 2 | PR #48 squash-merged. T16 and T19 can use the scoped metadata reader. The server requests UTC without losing microseconds. |
| [M1-T42](M1/M1-T42-extraction-rpc.md) | Company-bound background extraction transport | done | `task/M1-T42-extraction-rpc` | 1 | PR #53 squash-merged. T49 owns polling and cancellation. Add a successful scanned Office fixture during T12 integration. |
| [M1-T43](M1/M1-T43-decision-encryption.md) | Authenticate each term decision independently | done | `task/M1-T43-decision-encryption` | 1 | PR #47 squash-merged. The decision context binds company, document, version, proposal, actor, action and decision ID. T14 will use it. |
| [M1-T44](M1/M1-T44-directory-conflicts.md) | Keep directory names out of conflict diagnostics | done | `task/M1-T44-directory-conflicts` | 1 | PR #49 squash-merged. Verified the log fix with bound parameters and parameter logging disabled. Integrate into T32 before review. T38 owns the next migration. |
| [M1-T45](M1/M1-T45-vault-actions.md) | Scoped web metadata edits and original attachment downloads | done | `task/M1-T45-vault-actions` | 1 | PR #51 squash-merged. T16 connects the scoped edit helper and same-origin POST download form. |
| [M1-T46](M1/M1-T46-record-operations.md) | Company profile and appointment operations | done | `task/M1-T46-record-operations` | 2 | PR #63 squash-merged. T19 will use server-captured company and edit targets. A save with appointment evidence must advance the revision. |
| [M1-T47](M1/M1-T47-vault-browser-runner.md) | Disposable authenticated vault browser runner | done | `task/M1-T47-vault-browser-runner` | 3 | PR #71 squash-merged. T61 owns remaining smoke isolation, T64 owns preflight diagnostics and T66 adds extraction. Use only production builds for Auth checks. |
| [M1-T48](M1/M1-T48-upload-route.md) | Same-origin web upload for documents and versions | done | `task/M1-T48-upload-route` | 2 | PR #68 squash-merged. T16 must keep the original IDs and submission on an ambiguous outcome. Cancellation before authorization prevents dispatch. |
| [M1-T49](M1/M1-T49-extraction-polling.md) | Lease-aware extraction polling and settlement | done | `task/M1-T49-extraction-polling` | 2 | PR #56 squash-merged. T12 supplies the processor and startup configuration. The loop drains one processor before starting another. |
| [M1-T50](M1/M1-T50-extraction-payloads.md) | Canonical page and proposal validation for storage and review | done | `task/M1-T50-extraction-payloads` | 2 | PR #69 squash-merged. Use the bounded readers for T12, T14 and T15. Verify authenticated decryption before opening stored values. |
| [M1-T51](M1/M1-T51-company-history.md) | Point-in-time company and directory history | done | `task/M1-T51-company-history` | 2 | PR #54 squash-merged. T52 follows the replay conventions for document metadata. T22 loads scoped events and rechecks permissions. |
| [M1-T52](M1/M1-T52-vault-history.md) | Point-in-time document metadata and version history | done | `task/M1-T52-vault-history` | 4 | PR #60 squash-merged. T58 can replay authorized catalog and evidence metadata. T22 must recheck exact source links before display. |
| [M1-T53](M1/M1-T53-review-rpc.md) | Worker transport for authorized review, decisions and search | done | `task/M1-T53-review-rpc` | 2 | PR #61 squash-merged. T14 and T15 can use the scoped worker transport with verified actor and company. |
| [M1-T54](M1/M1-T54-obligation-operations.md) | Authorized obligation reads, saves and evidence checks | done | `task/M1-T54-obligation-operations` | 2 | PR #59 squash-merged. Admin checks are independent of owner paging. T21 must use render-time action targets and verify live reads and writes. |
| [M1-T55](M1/M1-T55-vault-browsing.md) | Workspace document browsing and version links | done | `task/M1-T55-vault-browsing` | 2 | PR #62 squash-merged. Scoped vault browsing and exact version links verified at desktop and compact widths. T16 will add writes and downloads. |
| [M1-T56](M1/M1-T56-access-pagination.md) | Reach every invitation and membership in access settings | done | `task/M1-T56-access-pagination` | 2 | PR #66 squash-merged. All memberships and invitations are reachable. Paging moves focus to the updated heading. T67 now protects callback traces. |
| [M1-T57](M1/M1-T57-obligation-history.md) | Replay manual obligations and their closing evidence | done | `task/M1-T57-obligation-history` | 1 | PR #64 squash-merged. T58 will load authorized history and T22 will verify exact evidence links. |
| [M1-T58](M1/M1-T58-history-reads.md) | Authorized event reads for workspace history | done | `task/M1-T58-history-reads` | 2 | PR #67 squash-merged. T22 must reauthorize each source link and handle an unavailable or incomplete history explicitly. |
| [M1-T59](M1/M1-T59-lumen-agreement.md) | Fictional Lumen Labs agreement and source expectations | done | `task/M1-T59-lumen-agreement` | 1 | PR #65 squash-merged. Two synthetic agreement versions and one separate privilege fixture available for T12, T17 and T23. |
| [M1-T60](M1/M1-T60-decision-payloads.md) | Seal and verify source-bound human review values | done | `task/M1-T60-decision-payloads` | 2 | PR #70 squash-merged. T14 must authenticate the source, enforce authority and clear its company key after use. |
| [M1-T61](M1/M1-T61-health-runner.md) | Release smoke-test listeners before authenticated browser runs | done | `task/M1-T61-health-runner` | 1 | PR #80 squash-merged. Isolated smoke servers exclude deployment settings and release both ports after use, including interrupted runs. |
| [M1-T62](M1/M1-T62-review-contract.md) | Shared request and response validation for term review | done | `task/M1-T62-review-contract` | 2 | PR #72 squash-merged. T63 creates a fresh server-side UUID for each submission. T14 echoes it after verifying the persisted receipt and generates the decision ID independently. |
| [M1-T63](M1/M1-T63-review-client.md) | Authenticated web caller for term review and decisions | done | `task/M1-T63-review-client` | 2 | PR #75 squash-merged. Use the render-bound server target and explicit decision controls in T17. T68 covers the shared session client and proxy. |
| [M1-T64](M1/M1-T64-gateway-readiness.md) | Diagnose disposable verification logging checks without exposing links | done | `task/M1-T64-gateway-readiness` | 3 | PR #81 squash-merged. Round 3 approved. A gateway initialized by the older launcher may require a restart. Original hosted failure cause remains unknown. |
| [M1-T65](M1/M1-T65-extraction-startup.md) | Start extraction for one configured company after worker readiness | done | `task/M1-T65-extraction-startup` | 1 | PR #85 squash-merged. Scoped extraction starts only after binding. The worker checks the optional LibreOffice path on conversion. T66 awaits T64. |
| [M1-T66](M1/M1-T66-extraction-browser.md) | Exercise company-scoped extraction on the disposable browser stack | done | `task/M1-T66-extraction-browser` | 1 | PR #89 squash-merged. Use OPENCHARTER_AUTH_BROWSER_EXTRACTION=1 with the production Auth runner for T17, T18 and T23. |
| [M1-T67](M1/M1-T67-dev-traces.md) | Keep authorization callback queries out of development traces | done | `task/M1-T67-dev-traces` | 1 | PR #73 squash-merged. Use the two supported launch commands. Raw framework development commands can retain callback query values. Treat older traces as sensitive. |
| [M1-T68](M1/M1-T68-session-redirects.md) | Reject unexpected redirects from configured Supabase endpoints | done | `task/M1-T68-session-redirects` | 1 | PR #78 squash-merged. Configure the canonical Supabase origin to serve Auth and PostgREST directly. Server requests reject same-origin and cross-origin redirects. |
| [M1-T69](M1/M1-T69-appointments-ui.md) | Manage officer and director appointments from the directory | done | `task/M1-T69-appointments-ui` | 2 | PR #83 squash-merged. Round 2 approved. Dated leadership terms link directory entries and immutable evidence. |
| [M1-T70](M1/M1-T70-search-client.md) | Resolve authorized search results to current vault versions | done | `task/M1-T70-search-client` | 2 | PR #79 squash-merged. Round 2 approved. Search verifies current nonprivileged versions before navigation. T18 owns browser coverage. |
| [M1-T71](M1/M1-T71-vault-actions-ui.md) | Edit vault metadata and download exact originals | done | `task/M1-T71-vault-actions-ui` | 1 | PR #88 squash-merged. Metadata editing and exact original downloads are available under current authority. |
| [M1-T72](M1/M1-T72-history-sources.md) | Verify exact source links for workspace history | done | `task/M1-T72-history-sources` | 2 | PR #84 squash-merged. The helper resolves exact source links for an explicitly selected event. T22 owns timeline integration. |
| [M1-T73](M1/M1-T73-viewer-citations.md) | Show an exact citation on one authorized page at a time | done | `task/M1-T73-viewer-citations` | 1 | PR #86 squash-merged. T17 can present one authorized page and focus the exact occurrence without preloading the entire file. |
| [M1-T74](M1/M1-T74-history-presentation.md) | Describe historical states and event changes for the timeline | done | `task/M1-T74-history-presentation` | 2 | PR #92 squash-merged. Round 2 approved. Typed snapshots and change details preserve exact references for T22. |
| [M1-T75](M1/M1-T75-task-layout.md) | Check milestone folders and task links in CI | done | `task/M1-T75-task-layout` | 6 | PR #93 squash-merged. The existing unit suite now enforces milestone folders, matching metadata and one ledger link per task. Keep STATUS.md and TEMPLATE.md at the shared root. |

### M2 Equity

| Task | Title | State | Branch | Review rounds | Notes |
| --- | --- | --- | --- | --- | --- |
| [M2-T01](M2/M2-T01-ocf-reference.md) | Pin and verify official Open Cap Format schemas | done | `task/M2-T01-ocf-reference` | 1 | PR #101 squash-merged. OCF v1.2.1 pinned. All 188 schemas independently matched. Separate Schema and Documentation License 1.0.1 with required notices. |
| [M2-T02](M2/M2-T02-exact-arithmetic.md) | Create the equity package and exact arithmetic primitives | done | `task/M2-T02-exact-arithmetic` | 1 | PR #98 squash-merged. Bounded exact equity arithmetic and explicit rounding. No runtime dependencies. |
| [M2-T03](M2/M2-T03-safe-examples.md) | Independently derive published SAFE conversion golden cases | done | `task/M2-T03-safe-examples` | 2 | PR #99 squash-merged. Series A simulator exit fixture and Series Seed comparison verified. Published rounded values documented separately. |
| [M2-T04](M2/M2-T04-equity-permissions.md) | Define and test company-scoped Equity permissions | done | `task/M2-T04-equity-permissions` | 1 | PR #100 squash-merged. Company-scoped eligibility helper. Server authorization, RLS and recorded approvals remain mandatory. |
| [M2-T05](M2/M2-T05-ocf-validation.md) | Validate every OCF object and file offline | done | `task/M2-T05-ocf-validation` | 3 | PR #106 squash-merged. Offline OCF v1.2.1 validator, exact JSON checks, prototype-safe uniqueness and draft-07 stored contact grammar. |
| [M2-T06](M2/M2-T06-posting-storage.md) | Restrict the immutable OCF object store and posting journal | done | `task/M2-T06-posting-storage` | 1 | PR #102 squash-merged. Immutable storage and private posting journal. Direct writes denied. T22–T24 and T27–T28 supply recorded approval, evidence and the validated write path. |
| [M2-T07](M2/M2-T07-priced-round.md) | Price a round and allocate new shares exactly | done | `task/M2-T07-priced-round` | 1 | PR #104 squash-merged. Exact pricing, whole-share allocation, pro rata inclusion and extra participation. T50 connects SAFE conversions. |
| [M2-T08](M2/M2-T08-safe-conversion.md) | Convert pre-money and post-money SAFEs | done | `task/M2-T08-safe-conversion` | 3 | PR #108 squash-merged. Exact pre-money and post-money SAFE conversions, MFN and discount elections. T50 links pricing and participation. |
| [M2-T09](M2/M2-T09-note-conversion.md) | Accrue and convert convertible notes | done | `task/M2-T09-note-conversion` | 2 | PR #103 squash-merged. Exact note accrual and conversion with explicit terms. T49 extends pricing to recurring ratios. |
| [M2-T10](M2/M2-T10-pool-top-up.md) | Compute pre-money and post-money pool top-ups | done | `task/M2-T10-pool-top-up` | 2 | PR #105 squash-merged. Pre-money 250 and post-money 235 golden top-ups verified. |
| [M2-T11](M2/M2-T11-waterfall.md) | Allocate liquidation proceeds by class and seniority | done | `task/M2-T11-waterfall` | 3 | PR #109 squash-merged. Bounded liquidation waterfall and exact payment, tier and residual comparisons. |
| [M2-T12](M2/M2-T12-ocf-input.md) | Decode bounded OCF file packages without lossy conversions | done | `task/M2-T12-ocf-input` | 2 | PR #119 squash-merged. Offline package verification, exact issuer and metadata retention confirmed. A read-only TypeScript type for nested frozen values remains optional. |
| [M2-T13](M2/M2-T13-ocf-export.md) | Produce a validating deterministic OCF package and safe CSV | done | `task/M2-T13-ocf-export` | 2 | PR #124 squash-merged. Deterministic file packing, manifest revalidation and CSV protection approved in round 2. |
| [M2-T14](M2/M2-T14-ocf-fixture.md) | Create the fictional Lumen Labs OCF package and CI round trip | done | `task/M2-T14-ocf-fixture` | 1 | PR #128 squash-merged. Lumen Labs round trip and 10,000,000 fully diluted opening shares verified. |
| [M2-T15](M2/M2-T15-ocf-relationships.md) | Verify ledger object references and deterministic replay order | done | `task/M2-T15-ocf-relationships` | 6 | PR #114 squash-merged. Round 6 approval. Award transfers preserve plan restrictions. T70 tracks worker restart test isolation. |
| [M2-T16](M2/M2-T16-stock-replay.md) | Replay stock issues and changes in ownership | done | `task/M2-T16-stock-replay` | 2 | PR #134 squash-merged. Stock replay approved in round 2. Both same-day acceptance orders pass. T17 reconciles linked instruments. |
| [M2-T17](M2/M2-T17-instrument-replay.md) | Replay grants, warrants and convertible instruments | changes_requested | `task/M2-T17-instrument-replay` | 1 | Fix 1 assigned. Support native Node 24, order retained quantities before retirement and compare effective class and exact same-currency prices while preserving raw terms. |
| [M2-T18](M2/M2-T18-vesting.md) | Replay vesting dates, cliffs and acceleration | todo | `task/M2-T18-vesting` | 0 | Compose T64 condition graphs and T65 statements. Reconcile materialized dates, apply accelerations, termination and cutoffs, and expose the combined vesting calculation. |
| [M2-T19](M2/M2-T19-plans.md) | Calculate equity plan commitments and reserves | todo | `task/M2-T19-plans` | 0 | Wait for T17, T18. |
| [M2-T20](M2/M2-T20-cap-table.md) | Assemble point-in-time cap tables by class and stakeholder | todo | `task/M2-T20-cap-table` | 0 | Use T75 for remaining vested balances, pending releases and early-exercise restrictions. Include T74 warrant quantities and provenance. |
| [M2-T21](M2/M2-T21-ledger-checks.md) | Flag share, valuation, approval and evidence exceptions | todo | `task/M2-T21-ledger-checks` | 0 | Wait for T20. |
| [M2-T22](M2/M2-T22-approval-requests.md) | Record immutable Equity proposals and explicit admin decisions | done | `task/M2-T22-approval-requests` | 2 | PR #112 squash-merged. One explicit admin decision per proposal with exact digest and grant versions. Decision and audit commit together. |
| [M2-T23](M2/M2-T23-atomic-posting.md) | Commit one approved and validated OCF batch atomically | done | `task/M2-T23-atomic-posting` | 1 | PR #133 squash-merged. One approved proposal per posting. T24 binds the instrument and consent versions. T27 must revalidate at the worker. |
| [M2-T24](M2/M2-T24-transaction-sources.md) | Bind transactions to exact instruments and consents | done | `task/M2-T24-transaction-sources` | 2 | PR #137 squash-merged. Evidence read approved in round 2. Includes both stakeholder change events and separate instrument and consent checks. |
| [M2-T25](M2/M2-T25-ledger-read.md) | Read complete scoped OCF revisions with current authority | done | `task/M2-T25-ledger-read` | 4 | PR #111 squash-merged. Round 4 verified complete RLS-scoped reads around the final bearer verification instant. |
| [M2-T26](M2/M2-T26-equity-transport.md) | Add authenticated private Equity request transport | done | `task/M2-T26-equity-transport` | 1 | PR #126 squash-merged. Receiver verified with all operations disabled pending T58 and T28. |
| [M2-T27](M2/M2-T27-posting-service.md) | Validate proposed batches and apply only approved revisions | todo | `task/M2-T27-posting-service` | 0 | Read existing transaction evidence via T73 alongside T66 before validating a proposal or its execution. |
| [M2-T28](M2/M2-T28-equity-storage-adapter.md) | Connect the worker to restricted Equity storage operations | todo | `task/M2-T28-equity-storage-adapter` | 0 | Connect only the verified T68 adapter and T27 handlers. Own isolated end-to-end storage verification. |
| [M2-T29](M2/M2-T29-posting-review.md) | Show and decide exact Equity posting requests | todo | `task/M2-T29-posting-review` | 0 | Use T78 for the decision and posting handoff. Require explicit review of T69 effects, keep recovery separate from confirmation and verify via real browser tests. |
| [M2-T30](M2/M2-T30-package-import.md) | Review and import official OCF file sets | todo | `task/M2-T30-package-import` | 0 | Use T77 for authenticated proposal submission. The browser must preserve exact package bytes. |
| [M2-T31](M2/M2-T31-package-download.md) | Provide audited OCF and CSV downloads | todo | `task/M2-T31-package-download` | 0 | Use T76 for the exact authorized export and audit receipt. T31 owns assembly, final check and protected delivery. |
| [M2-T32](M2/M2-T32-native-objects.md) | Propose issuer, stakeholder, class and plan records | todo | `task/M2-T32-native-objects` | 0 | Use T77 for validated native submission. Keep authority and evidence out of URLs. |
| [M2-T33](M2/M2-T33-native-issuance.md) | Enter stock, award and financing issuance proposals | todo | `task/M2-T33-native-issuance` | 0 | Wait for T32, T24. |
| [M2-T34](M2/M2-T34-native-changes.md) | Enter security lifecycle, plan and vesting changes | todo | `task/M2-T34-native-changes` | 0 | Wait for T33. |
| [M2-T35](M2/M2-T35-equity-dashboard.md) | Show as-of cap tables, checks and completed financings | todo | `task/M2-T35-equity-dashboard` | 0 | Show T73 authorized exact evidence and individual missing-link findings. Keep the whole view unavailable on incomplete reads. |
| [M2-T36](M2/M2-T36-plans-and-grants.md) | Present vesting, equity pools and grant review | todo | `task/M2-T36-plans-and-grants` | 0 | Wait for T18, T19, T21, T35. |
| [M2-T37](M2/M2-T37-grant-packets.md) | Prepare grant packets and an approval-bound signature handoff | todo | `task/M2-T37-grant-packets` | 0 | Wait for T36, T24. |
| [M2-T38](M2/M2-T38-holder-access.md) | Restrict a stakeholder projection to one verified holder | todo | `task/M2-T38-holder-access` | 0 | Wait for T23, T24, T20. |
| [M2-T39](M2/M2-T39-holder-view.md) | Display only the verified holder’s holdings and documents | todo | `task/M2-T39-holder-view` | 0 | Wait for T38, T36. |
| [M2-T40](M2/M2-T40-simulation-engine.md) | Compose deterministic dilution and exit scenarios | todo | `task/M2-T40-simulation-engine` | 0 | Use T49 for exact note prices and T50 for the combined SAFE and priced financing path. Verify every ownership snapshot. |
| [M2-T41](M2/M2-T41-simulator-controls.md) | Build the interactive Equity simulator | todo | `task/M2-T41-simulator-controls` | 0 | Wait for T03, T35, T40. |
| [M2-T42](M2/M2-T42-scenario-language.md) | Translate financing questions to confirmed simulator inputs | todo | `task/M2-T42-scenario-language` | 0 | Wait for T40, T41. |
| [M2-T43](M2/M2-T43-scenario-storage.md) | Isolate saved simulations and approved read-only shares | todo | `task/M2-T43-scenario-storage` | 0 | Wait for T04, T40, T24. |
| [M2-T44](M2/M2-T44-saved-scenarios.md) | Save, duplicate and compare named scenarios | todo | `task/M2-T44-saved-scenarios` | 0 | Wait for T41, T43. |
| [M2-T45](M2/M2-T45-scenario-sharing.md) | Approve and revoke read-only scenario links | todo | `task/M2-T45-scenario-sharing` | 0 | Wait for T43, T44. |
| [M2-T46](M2/M2-T46-equity-exit.md) | Prove the M2 OCF and published SAFE exit tests | todo | `task/M2-T46-equity-exit` | 0 | Include exact reordered allocation checks. Compare ExactValue results by ratios or .compare, including nested trace entries. |
| [M2-T47](M2/M2-T47-proposal-storage.md) | Store immutable validated Equity proposals | done | `task/M2-T47-proposal-storage` | 2 | PR #107 squash-merged. Immutable worker submissions with separate review and batch digests. No approval or ledger mutation. |
| [M2-T48](M2/M2-T48-proposal-read.md) | Retrieve exact Equity review and execution inputs | done | `task/M2-T48-proposal-read` | 2 | PR #118 squash-merged. Admin list and detail, original decision receipt and worker-only execution read verified. T58 enforces grant version uniqueness. |
| [M2-T49](M2/M2-T49-note-prices.md) | Preserve exact financing prices in note conversions | done | `task/M2-T49-note-prices` | 1 | PR #113 squash-merged. T07 prices remain exact through T09 conversions. Direct amounts still require decimal strings. |
| [M2-T50](M2/M2-T50-safe-financing.md) | Reconcile SAFE conversions and priced financing allocations | done | `task/M2-T50-safe-financing` | 1 | PR #117 squash-merged. T07 and T08 use the same exact quote and the pre-increase participation basis. Holder and class deltas reconciled. |
| [M2-T51](M2/M2-T51-round-inputs.md) | Use one validated snapshot of priced round terms | done | `task/M2-T51-round-inputs` | 1 | PR #110 squash-merged. Validated snapshot and dense lists preserve T07 pricing and prevent changed terms. |
| [M2-T52](M2/M2-T52-round-exact-tests.md) | Verify exact round values when buyer order changes | done | `task/M2-T52-round-exact-tests` | 1 | PR #116 squash-merged. Reordered output tests now include all exact nested components. |
| [M2-T53](M2/M2-T53-export-audit.md) | Authorize and audit a download of one ledger revision | in_review | `task/M2-T53-export-audit` | 0 | PR #143 at 4397dda. Fresh independent review assigned. |
| [M2-T54](M2/M2-T54-ocf-json.md) | Decode strict lossless OCF JSON bytes | done | `task/M2-T54-ocf-json` | 1 | PR #115 squash-merged. Bounded UTF-8 and JSON decoder before T05 application. T12 owns collection integrity. |
| [M2-T55](M2/M2-T55-profile-navigation-test.md) | Wait for the company record before testing the leadership link | done | `task/M2-T55-profile-navigation-test` | 1 | PR #121 squash-merged. All keyboard assertions preserved. The test waits for the company record and loaded appointments page. |
| [M2-T56](M2/M2-T56-equity-wire.md) | Define the Equity worker command and receipt contracts | done | `task/M2-T56-equity-wire` | 2 | PR #120 squash-merged. Bounded Equity command and response parsers approved. Decisions remain separate. T26 and T57 may consume these contracts. |
| [M2-T57](M2/M2-T57-equity-client.md) | Send scoped Equity commands from the authenticated web server | done | `task/M2-T57-equity-client` | 4 | PR #127 squash-merged. One exact bound response required. HTTPS deployment requires HTTP/1.1, explicit content length and graceful TLS shutdown. |
| [M2-T58](M2/M2-T58-grant-version.md) | Prevent repeated membership versions after edits or reinstatement | done | `task/M2-T58-grant-version` | 3 | PR #123 squash-merged. Grant ID rotation approved after two fixes. Cutover invalidates stale forms, proposals and decisions and preserves permissions and audit history. |
| [M2-T59](M2/M2-T59-proposal-identity.md) | Verify the exact database batch and proposal digests | done | `task/M2-T59-proposal-identity` | 2 | PR #122 squash-merged. Bounded exact digests matched 25 PostgreSQL vectors after round 2. |
| [M2-T60](M2/M2-T60-review-contracts.md) | Validate and bind proposal detail and decision results | in_review | `task/M2-T60-review-contracts` | 0 | PR #142 at 7840a73. Fresh independent review assigned. |
| [M2-T61](M2/M2-T61-race-test-migrations.md) | Restore the vault and term race suites across Equity migrations | done | `task/M2-T61-race-test-migrations` | 1 | PR #125 squash-merged. Both race suites passed against 21 migrations. Repeat with T58 integrated. |
| [M2-T62](M2/M2-T62-class-history.md) | Resolve dated authorization and stock conversion terms | done | `task/M2-T62-class-history` | 1 | PR #130 squash-merged. Exact class history verified at transaction and civil cutoffs. Unbound or ambiguous rights supply no rate. |
| [M2-T63](M2/M2-T63-convertible-replay.md) | Reconcile outstanding SAFE and note amounts | done | `task/M2-T63-convertible-replay` | 1 | PR #135 squash-merged. T17 can join result IDs to stock history while preserving outstanding principal separately for each currency. |
| [M2-T64](M2/M2-T64-vesting-conditions.md) | Resolve OCF v1 vesting conditions by security | in_review | `task/M2-T64-vesting-conditions` | 5 | APPROVE. Hosted run 49327209360 passed. Independent comparisons passed for 1,200 calendar graphs, 260 same-day allocation graphs, seven allocation modes and 450 unrelated siblings. |
| [M2-T65](M2/M2-T65-vesting-statements.md) | Evaluate OCF v2 vesting statements and event gates | done | `task/M2-T65-vesting-statements` | 4 | PR #132 squash-merged. Statement schedules approved in round 4. Contingent chains require a common possible start. T18 handles vesting adjustments. |
| [M2-T66](M2/M2-T66-shared-ledger-reader.md) | Reuse the verified ledger snapshot in the worker | done | `task/M2-T66-shared-ledger-reader` | 1 | PR #138 squash-merged. Shared ledger reader approved in round 1. Worker checks exact bearer and grant. T73 covers posted evidence. |
| [M2-T67](M2/M2-T67-review-reads.md) | Load exact Equity proposals for admin review | todo | `task/M2-T67-review-reads` | 0 | Wait for T25, T57, T60, T66. |
| [M2-T68](M2/M2-T68-posting-rpc.md) | Bind privileged Equity RPCs to verified worker inputs | todo | `task/M2-T68-posting-rpc` | 0 | Wait for T23, T24, T26, T60, T66. |
| [M2-T69](M2/M2-T69-posting-preview.md) | Validate the complete proposed ledger for review and execution | todo | `task/M2-T69-posting-preview` | 0 | Wait for T13, T21, T24, T60. |
| [M2-T70](M2/M2-T70-worker-restart-test.md) | Make extraction restart checks observe the bound listener | done | `task/M2-T70-worker-restart-test` | 2 | PR #129 squash-merged. Worker fixture uses distinct ports and checks readiness before each claim. No runtime change. |
| [M2-T71](M2/M2-T71-proposal-json.md) | Decode complete Equity proposal responses without losing JSON tokens | done | `task/M2-T71-proposal-json` | 1 | PR #136 squash-merged. Aggregate decoder accepts bounded multi-file proposals while preserving individual file limits. T72 and T60 verify the decoded shapes. |
| [M2-T72](M2/M2-T72-review-metadata.md) | Verify admin queue pages and historical decision receipts | done | `task/M2-T72-review-metadata` | 1 | PR #139 squash-merged. Admin queue and historical receipt checks approved in round 1. T60 owns the full payloads and server export. |
| [M2-T73](M2/M2-T73-posted-evidence-reader.md) | Load authorized instrument and consent links with a ledger snapshot | in_progress | `task/M2-T73-posted-evidence-reader` | 0 | Executor assigned the shared T24 evidence read. Support TX_ and both stakeholder change events. Inject bounded decoding from the server caller so core stays independent of Equity. T60 exposes the T71 decoder. |
| [M2-T74](M2/M2-T74-warrant-replay.md) | Reconcile warrant exercises and outstanding rights | in_review | `task/M2-T74-warrant-replay` | 0 | PR #141 at 16a3242. Fresh independent review assigned. |
| [M2-T75](M2/M2-T75-award-vesting-balances.md) | Reconcile award movements with vesting and exercise windows | todo | `task/M2-T75-award-vesting-balances` | 0 | Wait for T17, T18. |
| [M2-T76](M2/M2-T76-export-receipt.md) | Verify an authorized export receipt and manifest context | todo | `task/M2-T76-export-receipt` | 0 | Wait for T53, T60, T66. |
| [M2-T77](M2/M2-T77-proposal-submission.md) | Stage native and import proposals from the web server | todo | `task/M2-T77-proposal-submission` | 0 | Wait for T57, T60, T66. |
| [M2-T78](M2/M2-T78-decision-client.md) | Bind an explicit admin decision to an exact reviewed proposal | todo | `task/M2-T78-decision-client` | 0 | Wait for T22, T57, T60, T67. |

## Local verification environment

The full stack reached 44 GB during image pulls on Docker's vfs driver. The initial M0 probe used a disposable local project named `stack` with database, auth, gateway, PostgREST and Mailpit selected. Leave `stack` untouched. Use `OPENCHARTER_LOCAL_PROJECT_ID=opencharter` only for the loopback development project with approved migrations. Use isolated projects for all other runs. The cloud proxy caused the Auth container's internal health probe to return 403. Its direct loopback probe succeeded with wget proxying disabled. The initial M0 probe used disabled optional services, repeated exclusion flags and `--ignore-health-check`, followed by explicit HTTP and DB checks. Never print the CLI's connection summary. No remote database changes or live model evaluations have been made.

### Local authentication checks

The first integrated app sign-in walkthrough verified five fictional users and their exact sets of 10, 4, 5, 3 and 2 navigation links for admin, member, counsel, finance and advisor respectively. The local Supabase gateway recorded one-time verification query parameters in its default access log. Seven such requests were counted on this disposable stack. Do not share those logs. Access logging for the proxy was disabled in the running scratch container and a harmless probe confirmed the change. A repeat sign-in added no verification log entry. Recreating the gateway loses that change. T07 now checks the running gateway configuration with a synthetic probe and runs browser tests against a disposable database and mailbox. Do not run fixture-creating browser checks against the seeded development project.

The T06 drawer fix in #12 was reviewed separately and merged into #7. The T11 client in #11 was merged into M0 and retained in the #5 conflict resolution. The T15 launcher check rejects existing auto-confirming projects. Existing confirmation timestamps need separate verification before using a hosted project.

## Owner decisions (2026-12-01)

- Code and documentation use AGPL-3.0-or-later. The investor dataset uses CC BY 4.0. See decision 0001.
- Use a Google Workspace internal OAuth app by default. Document forwarding to an inbox as the fallback.
- Implement sealed envelopes behind a setting in M4. Defer to M9 only if needed to protect the M4 exit test, with the reason recorded here.

## Open questions for the owner

None.

## Model substitutions

The 2026-12-12 resume uses GPT-6.3 Astra as the orchestrator in place of GPT-6.2 Astra. Executors and reviewers use GPT-6.2 Sol at high and xhigh respectively.
