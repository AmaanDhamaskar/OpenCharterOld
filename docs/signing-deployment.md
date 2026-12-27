# Deploying signing

Signing remains disabled until its commands, runtime roles and deployment checks are in place.
Docker Compose can put the signing broker on the web origin and run PostgreSQL under the
deployment owner's control. The Vercel profile needs a separate same-origin ingress for signing
and a hosted Supabase project that passes the same database and Auth checks. No hosted project
has been qualified by this task. See [decision 0072](decisions/0072-signing-deployment.md).

## Routing and process boundaries

| Boundary | Docker Compose | Vercel, hosted Supabase and a worker host |
| --- | --- | --- |
| Public web origin | A public HTTPS ingress serves the Next.js app and forwards the signing namespace directly to a dedicated Node web broker. Only the ingress publishes ports. | A deployer-controlled public HTTPS ingress owns the canonical app origin. It sends the whole signing namespace, including landing pages, CSRF and artifact routes, directly to the Node web broker. It proxies the other app paths to a fixed, TLS-verified Vercel upstream. The signing paths never traverse Vercel Functions, Middleware, rewrites or CDN caching. |
| Web and database separation | Next.js uses the existing Supabase APIs. Signing broker, lane processes and PostgreSQL use separate internal networks and listeners. | The web app uses hosted Supabase APIs. The ingress, broker and signing processes run on a supported container host or private network under the operator's control. Only the signing processes and restricted installer need the direct database route. |
| Private signing routes | The broker calls distinct member and guest HTTPS endpoints over restricted private networks. The effect lane and issuer take work over their own private interfaces. | Use the same private routes and workload identities on the worker host or private network. Hosting the general worker on the same machine requires separate containers, process identities, credentials and firewall rules. |
| Certificate control | Dedicated control process and independent durable state outside the primary's backup and restore domain. The offline owner confirms each certificate decision. | The same control process, independent state and owner console run in operator-controlled custody. The application host and hosted Supabase have no authority to replace this state. |

The ingress and broker are proposed deployment components. The repository's local runner and
architecture sketch do not constitute a packaged signing deployment. Keep the signing broker
server-only and outside Next.js Proxy and Server Actions. Next.js Proxy buffers request bodies and
its experimental body limit can pass a truncated body to the handler. Use hard byte enforcement in
the ingress and broker. Vercel Functions default to 4.5 MB for request bodies and buffered
responses. The public beta raises the request cap to 20 MiB for Node.js, Python and Bun with
Fluid Compute, Performance memory (4 GB, Pro or Enterprise), `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`
and a redeploy. Edge retains the 4.5 MB limit. Routing Middleware receives only headers on the
beta path. Streamed responses are exempt from the buffered response cap.
[Vercel Functions limits](https://vercel.com/docs/functions/limitations) ·
[Vercel runtime and payload guidance](https://github.com/vercel/vercel-plugin/blob/7f509c81e0de4819345313a8e216f57ad2e447a1/skills/vercel-functions/SKILL.md#L573-L578) ·
[Next.js Proxy request buffering](https://nextjs.org/docs/app/api-reference/config/next-config-js/proxyClientMaxBodySize)

The beta still falls short of the 25 MiB signing request budget. A 24 MiB rendition plus
33 bytes of framing alone exceeds 20 MiB on a request hop. Response streaming can carry
a large download, provided the release audit has committed before the first byte. Use the
dedicated broker before Vercel to qualify the full signing transport in both directions
and enforce same-origin authorization, private authenticated hops, byte and time limits,
and the release gate at one boundary. Qualify effective Vercel CPU, memory, duration and
request and response limits for ordinary web routes on the selected plan and runtime.
Signing time and resource budgets belong to the private host.

Use an exact route allowlist and a single canonical HTTPS origin. Reject alternate hosts and
ambiguous, encoded or rewritten signing paths before selecting an upstream. Reserve the namespace
in the Vercel build as well, so aliases, previews and direct upstream requests cannot serve a
signing endpoint. Qualify the fixed upstream host and SNI, canonical-origin handling, and the
effective Vercel deployment protections for direct access. Preserve canonical-origin Auth
redirects and cookie semantics on the ordinary web paths. Resolve the member's active company
from authenticated workspace state and feed the broker the exact same verified Auth cookie
session and bearer. Wire the existing sign-out paths into the T88 signing revocation contract.
Use host-only Secure cookies, scope guest credentials to signing routes, and strip them on the
Vercel leg even for a crafted direct path. No cross-origin credential handoff or Vercel-to-worker
signing call is required. Qualify Auth refresh, sign-out and workspace selection through the
ingress before enabling the member lane.
[Vercel request headers](https://vercel.com/docs/headers/request-headers) ·
[Vercel deployment protection](https://vercel.com/docs/deployment-protection) ·
[T88 request boundary](signing-service.md#request-and-authority-boundaries)

The broker accepts only closed same-origin POST commands with exact configured Origin and Host
and purpose-bound CSRF. Landing GETs, prefetches and scanners are inert. Suppress redirects,
automatic retries, credential capture and shared caching. Accept the client IP for private
signature evidence only from the first configured ingress, which derives it from the socket peer
or an independently authenticated upstream and replaces all inbound forwarding claims. Authenticate
the ingress-to-broker hop, strip browser-supplied forwarding, identity and authorization headers,
and pass a bounded provenance value only on that hop. Treat Vercel's headers as out of scope for
signing IP evidence in this topology. If provenance cannot be established, record the contract's
`unavailable` observation with a null address. Qualify real-IP behavior behind any load balancer,
including forged chains and direct-origin probes. [Private address evidence](signing-address-evidence.md#record-the-signature-and-its-evidence-together)

Use private mTLS for broker-to-member and broker-to-guest HTTPS, with separate route identities,
the exact server DNS name, pinned deployment CA and an allowlisted peer identity at each end.
Authenticate the ingress-to-broker hop too. Use distinct private workload identities and audiences
for effect, issuer and control calls. Deny public listeners, cross-lane calls and browser
callbacks on each service. Deny general worker and Agent access to signing credentials, routes
and private storage. Apply private networks, firewall rules and default-deny egress. Only
explicitly configured Auth, primary, provider and custody paths are reachable from their owning
processes. A Compose internal network can isolate a lane. Provide separately restricted egress for
a lane that needs an external peer. Check applied resource and network settings in the actual
runtime. [Compose networks](https://docs.docker.com/reference/compose-file/networks/#internal) ·
[Compose resource limits](https://docs.docker.com/reference/compose-file/deploy/#resources) ·
[NGINX TLS](https://nginx.org/en/docs/http/ngx_http_ssl_module.html) ·
[NGINX upstream TLS](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_ssl_verify)

## Database, Auth and certificate control

- Use a checked `pg.Client` session to the writable PostgreSQL 17 primary. Verify hostname and CA
  over TLS, authenticated login and effective role, Read Committed, `row_security=on`,
  `fsync=on` and `synchronous_commit=on` before sending private binds. Hold the same physical
  connection through commit and ReadyForQuery, then close it. Size connections and quotas for
  each lane. PostgREST, Supavisor in either mode, PgBouncer and read replicas are outside this
  profile. Hosted Supabase direct connectivity needs IPv6 from the container network, or the IPv4
  add-on and a qualified IPv4 path. Its add-on replaces the direct endpoint's IPv6 record. Test
  network restrictions and failover with exact installer and lane egress addresses. If direct
  primary TLS and session identity cannot be proved, leave signing disabled.
  [Supabase direct and pooled routes](https://supabase.com/docs/guides/database/connecting-to-postgres) ·
  [Supabase network restrictions](https://supabase.com/docs/guides/platform/network-restrictions) ·
  [Supabase TLS enforcement](https://supabase.com/docs/guides/platform/ssl-enforcement) ·
  [T88 physical transaction profile](signing-service.md#physical-transaction-profile)
- Keep T88's four application callers for member, guest, effect and issuer work. Each is an execute-only
  LOGIN with only approved effective CONNECT, private schema USAGE and per-operation EXECUTE.
  Keep separate non-bypass NOLOGIN command owners and relation owners. Use narrowly scoped
  column and helper grants, forced RLS and a protected context bound to the authenticated login,
  backend and transaction. Preserve company-first locking, exact grant version and scope, shared
  parent and Auth locks, and the prescribed review, credential and journal locks. Keep the
  private schema outside PostgREST. A separate deployment installer must be able to provision
  owners, default ACLs, function grants, RLS and settings without broadening runtime permissions.
  T64 adds a **fifth restricted database login** for a distinct deployment control workload,
  with EXECUTE on only certificate-change functions. Qualify its owner, context, grants and
  physical transaction profile with the same rigor. It cannot issue a seal or provision roles.
  The offline owner, control service, issuer and DBA remain separate. [T88 roles](signing-service.md#database-functions-and-physical-sessions) ·
  [T64 custody and control](signing-activation.md#scope-and-custody)
- Inventory effective database CONNECT, TEMP and CREATE, schema USAGE and CREATE, transitive
  membership, role assumption, table and column grants, sequences and callable application or
  extension routines for every real login and owner. Default PUBLIC TEMP allows temporary
  tables even with no schema CREATE. Build and qualify any tighter ACL profile on an isolated
  database under installer control. Preserve required platform consumer rights through explicit
  grants approved for that profile before removing conflicting PUBLIC rights. Check PUBLIC
  routine defaults for each creator, existing routines and additive schema defaults.
  Private commands and helpers must lose PUBLIC EXECUTE in the transaction that creates them.
  Check the effective rights of Auth, PostgREST, Storage, API roles, the general worker and Agent
  alongside signing denies. Restrict Auth access to the required columns and fixed lock helpers.
  Where a row lock needs column UPDATE, prove the lock grant confers no mutation path.
  A managed project whose installer lacks the necessary ACL or parameter authority, or requires
  conflicting PUBLIC or Auth privileges, keeps affected lanes disabled. Supabase retains superuser
  custody and delegates some settings to the managed `postgres` role. Verify that role's
  authority over the exact settings, objects and grants.
  [Effective privilege proof](signing-role-qualification.md#effective-privileges-on-the-isolated-database) ·
  [PostgreSQL defaults](https://www.postgresql.org/docs/17/ddl-priv.html) ·
  [PostgreSQL default ACLs](https://www.postgresql.org/docs/17/sql-alterdefaultprivileges.html) ·
  [Supabase roles](https://supabase.com/docs/guides/database/postgres/roles) ·
  [Supabase configuration](https://supabase.com/docs/guides/database/postgres/configuration)
- Qualify the effective T87 settings on every private session before Parse or Bind. Require both
  parameter log lengths at zero, `log_statement=none`, `log_duration=off`, both duration
  thresholds at `-1`, `log_transaction_sample_rate=0`, `log_error_verbosity=terse`, and
  `log_min_messages=panic` and `log_min_error_statement=panic`. Use bounded binary binds and
  a protected subtransaction through immediate integrity checks. Verify every effective sink
  with synthetic markers, from pre-entry to commit and client teardown. Include provider
  collectors, SQL auditing and plan tracing, diagnostics and crash artifacts, Auth and ingress
  logs, and APM. Emit only fixed outcome codes and bounded counters. Keep durable product audits.
  If the operator cannot verify a sink or establish the effective configuration, leave the lane
  disabled. [T87 required profile](signing-sql-privacy.md#required-write-boundary) ·
  [PostgreSQL logging controls](https://www.postgresql.org/docs/17/runtime-config-logging.html)
- Qualify the exact configured issuer and every underlying Auth instance against T88. The
  initial profile requires Auth v2.200.0, with session timebox, inactivity and low-AAL timeouts
  unset and single-session enforcement off. A successful `getUser` and a live row can coexist
  with an expired effective session. The worker verifies the exact bearer and Auth user,
  checks issuer, audience, role, subject, non-anonymous status and session ID, then SQL locks
  the matching eligible user and session after the company and grant locks. In a fresh statement
  after waits, check any `nbf` and use the earlier of JWT `exp` and finite
  `auth.sessions.not_after` as the strict deadline. A null session deadline leaves JWT `exp`.
  Recheck before authorization and cap the transfer by that deadline. Require the protected
  profile generation at startup and under the transaction lock. Close admission and drain before
  changing the profile. A hosted version or policy that the operator cannot pin and attest,
  or an incompatible enforced session policy, keeps member signing disabled.
  [T88 member session profile](signing-service.md#member-session-profile) ·
  [Supabase session controls](https://supabase.com/docs/guides/auth/sessions)
- Keep the offline owner approval key outside every runtime. Stage immutable issuer bundle and
  passphrase versions in separate, restricted custody channels outside Supabase. Only the
  qualified issuer can open both for an admitted exact operation. Keep key material out of the
  web, general worker, database, native verifier, builds, logs and release artifacts. Scope
  deployer-supplied runtime secrets to the process that needs them. Credential keys stay in the
  guest lane, standard key access stays in authorized standard processing, and sealed keys stay
  in the authorized browser. The control service uses an independent append-only transition
  journal and monotonic checkpoint beyond the database restore boundary. Its atomic registry
  reserves the canonical public-key identity across all companies before private use, then
  permanently binds an exact committed activation, including after retirement or revocation.
  Hold the exclusive transition fence and keep issuance closed. After revalidating the
  transition and staging the state change, keep the primary transaction's company and
  certificate state locks while the control service makes the bounded wait for durable
  acknowledgment of the independent journal's exact `commit-armed` entry. Bind it to the
  primary transaction identity, intended history commitment and any required live
  reservation. Bound the wait by the primary transaction deadline and the live fence.
  Dispatch `COMMIT` only after acknowledgment while both remain valid. If acknowledgment
  expires, cancel and roll back the primary transaction without dispatching `COMMIT` and
  reread the journal. Keep admission closed and retain any unresolved reservation under
  the exclusive fence until the verified primary and independent journal prove the exact
  outcome. Persist the matching checkpoint and any permanent key binding on commit, or
  verify the preceding checkpoint and durably record the abort and reservation release.
  A restored primary missing the history row or an unfenced former issuer leaves
  admission closed. A database lease alone cannot fence key use.
  [T64 transition, replacement and recovery](signing-activation.md#installation-and-concurrency) ·
  [T64 independent transition evidence](signing-activation.md#independent-transition-evidence-and-recovery)

The ordinary Supabase 17.12 runner measured PUBLIC CONNECT and TEMP, default PUBLIC routine
EXECUTE and 353 callable non-catalog routines, with zero creatable schemas and zero reachable
application relations or sequences for the fresh test role. It rolled back its inventory.
The full NOLOGIN fixture instead ran and rolled back on the network-free pinned PostgreSQL
cluster, using a superuser-authenticated session to exercise the synthetic identities. This
proves the scoped synthetic bootstrap, exact ACL assertions, required column lock grant,
forced RLS, forged-context denial and rollback. Production LOGIN, T87 sinks, hosted Auth, network and certificate control require separate
qualification. Use the published run's job metadata
and review as the evidence record.
[T102 review](reviews/tasks/M4-T102.md#round-2) ·
[Hosted CI workspace job](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/52174836485/job/161344897363)

## Size and time budgets

| Hop or process | Gate |
| --- | --- |
| Browser to ingress to broker, and broker to private HTTPS lane | At most 64 KiB of validated metadata and one frame per request. Cap metadata-only bodies at 64 KiB and binary bodies at 25 MiB. Apply the cap to counted bytes even for chunked input. Reject compression, ambiguous lengths, overflow, surplus bytes and broken uploads. Enforce explicit header and connection limits. |
| Private HTTPS to broker to browser | Allow one verified binary frame at a time, with a 25 MiB response ceiling and bounded metadata. Enable backpressure and cancel upstream on disconnect or deadline. Send the exact expected representation, with no intermediary buffering, range replay, shared cache or transfer URL. Watch both response and request counters and test one-byte overflow in both directions. |
| PostgreSQL wire and bounded scratch | One owned binary frame plus bounded metadata per bind. Cap each original payload at 8 MiB, each standard rendition at 24 MiB, and each sealed rendition at 16 MiB, with 33 bytes per frame. Cap original and rendition stages separately at 32 MiB each. For eight documents, both stage sets together can reach 64 MiB plus 528 bytes of framing. The largest canonical Base64 row projection is 33,554,476 ASCII bytes. PostgreSQL wire projections never become web responses. |
| Transfer and verification process | Start at one active full set per process and a 384 MiB ceiling. Separately bound broker copies and streams, staging and database quotas, and native inspection, rendering, normalization and issuance. Measure Node RSS and backend peaks at maximum size with permitted lane concurrency. Enforce host CPU and memory budgets and reject saturation before opening a stage. |
| Render sandbox | T74's synthetic-only runtime uses one aggregate CPU, 512 MiB memory without swap, a 60-second container deadline, a 1 MiB file cap and 16 MiB private tmpfs. A production profile must separately qualify the admitted PDF subset, native limits and private scratch on both target architectures. Budget the keyless verifier and issuer separately. |
| Request and worker time | Qualify finite connection, TLS, upload, response and idle deadlines on the public and private hops, with an absolute broker deadline and deadline propagation. Bound the release by remaining session and authorization time. Release database locks before streaming. Keep external calls outside lock-held transactions except for the bounded T64 journal acknowledgment under the exclusive transition fence. Slow processing goes to fenced asynchronous work. |

For an NGINX ingress, `client_max_body_size` caps ingress bodies. The client body, proxy read,
proxy send and client send timeouts bound inactivity between operations. Turn off request and response buffering on the
signing paths, use HTTP/1.1 upstream for streaming chunked requests, and disable upstream retry.
The broker enforces the total deadlines and response byte ceiling. Check actual behavior with the
chosen ingress build and optional load balancer, including forced disconnects, slow peers and
cleanup. The two paths need the same signing limits even when their general web routes have
different limits. [NGINX core limits](https://nginx.org/en/docs/http/ngx_http_core_module.html) ·
[NGINX proxy controls](https://nginx.org/en/docs/http/ngx_http_proxy_module.html) ·
[T88 artifact transfer](signing-service.md#artifact-transfer-and-verification) ·
[Driver resource and topology gates](signing-driver.md#database-and-topology-gates) ·
[Renderer limits](signing-renderer-runtime.md#reproduce-the-checks)

### Standard renderer release gate

The transport caps do not qualify a PDF for rendering. T74's 1 MiB file cap is smaller than
the 8 MiB source limit and its 16 MiB private tmpfs cannot fit a full-size T76 raster. At
T29's 16,000,000-pixel ceiling, one RGB PPM can occupy 48,000,000 bytes plus its bounded
header. The same private scratch must hold the immutable read-only input, temporary
descriptor output and the rest of that invocation's bounded working files. Set finite
per-file and aggregate scratch ceilings that fit the authorized subset, alongside actual
backend, raster memory and source buffers. Admit only a set whose measured source and
projected raster work fit those ceilings. Reject outside the supported subset before drawing.
Process one page and keep one RGB surface at a time, check each output's exact size and
dimensions before allocation, debit cumulative raster and deadline budgets, and discard the
whole staged result if any page or cleanup fails. Qualify exact boundary and one-over cases
on both Linux architectures with private, disposable scratch, no network, and enforced
cancellation and process-tree cleanup.
[PDF size and pixel limits](signing-limits.md) ·
[T76 caller and private raster contract](signing-renderer.md#caller-contract)

User-document processing remains closed pending T82's patched and qualified dependency set
and redistribution checks under ADR 0055, and T114's independent full-precision Poppler page
identity, order, bounds and rotation agreement before allocation under ADR 0043. Test
against the same immutable input and pinned renderer configuration. Matching output
dimensions or rounded `pdfinfo` coordinates cannot establish full agreement. Keep the
T74 image on private synthetic fixtures until a reviewed production sandbox and both gates
are qualified.
[T82 dependency gate](decisions/0055-signing-inspector-dependency-update.md#remaining-release-work) ·
[T114 renderer evidence](tasks/M4/M4-T114-poppler-page-evidence.md) ·
[ADR 0043](decisions/0043-pdf-page-geometry.md)

## Four requests to qualify on each path

In Compose, the public ingress sends the following browser requests directly to its
containerized broker. In the Vercel profile, the public ingress sends those same requests to the
broker on the private worker host before selecting Vercel for the remaining web paths. Inside the
broker boundary both paths use the same role, custody and transaction profiles.

1. **Maximum review.** The browser starts the exact same-origin member staging attempt. The
   member lane reserves opaque stage and artifact IDs in a short committed transaction and
   admits one frame at a time over mTLS. Exercise the 8 MiB original and 24 MiB standard
   rendition limits and separate 32 MiB stage totals. For a standard source, exercise the
   existing same-origin `POST /api/vault/upload` through the selected ingress. An 8 MiB file
   becomes 11,184,812 ASCII bytes of canonical Base64 before JSON syntax and fields.
   Measure the complete serialized UTF-8 request body for both create and append,
   including escaped metadata and identity preconditions. Verify that the largest
   supported body fits every hop and the Vault parser's 12 MiB cap. Test a one-byte
   overflow of both the decoded-file and full-body caps.
   [Vault upload route](../apps/web/app/api/vault/upload/route.ts) ·
   [Vault upload parser](../apps/web/lib/vault/upload-input.ts)

   In Compose, qualify the ingress-to-Next.js hop for this Vault route. On Vercel, qualify
   the 20 MiB beta for the Vault route or direct that exact path at the same-origin ingress
   to a private Next.js host running the existing Vault handler. Verify origin, session,
   upload authorization and receipt checks on the chosen path. If no qualified Vault
   path carries the full body, keep maximum-size source intake unavailable. For review,
   resolve and authenticate the exact authorized Vault version. For sealed input, open
   and measure the PDFs in the authorized browser and bound sealed ciphertext in the lane.
   Prepare the exact T79 review projection and trusted measurements outside locks using
   the qualified isolated processors.
   In the synthetic demo, test maximal transport capacity independently of small offline
   renderer controls. Production standard review requires the patched runtime and independent
   page facts, and rejects sets outside the qualified subset before rasterization.
   The accepting transaction re-resolves the ordered projection from authoritative rows,
   rechecks exact authority, frame lengths and hashes, and commits the T04 review and T71
   artifacts together. A failed or oversized frame invalidates the affected stage and receives a
   fixed result. The signing broker and authorized Vault and signing services own the complete byte path. [Reviewed PDF checks](signing-reviewed-pdfs.md#required-check-before-use) ·
   [Review commitment](signing-review-commitment.md#prepare-persist-and-verify)
2. **Maximum download.** The browser POSTs an exact authorized member or guest download request.
   The private lane loads and verifies its immutable committed projection in bounded scratch,
   with no browser release from preparation. Reauthorize the exact current principal, version,
   artifact and deadline under fresh locks and commit the one-use release audit receipt. The
   broker validates private response scope and framing and starts streaming only after
   confirmed commit. Verify a 24 MiB standard PDF or 16 MiB sealed ciphertext frame through both
   HTTPS legs, with no storage URL or bytes on denial, rollback or uncertain commit. Stop on
   cancellation, expiry or known revocation. Treat retries, ranges and reconnects as fresh
   audited requests. An interrupted download can leave a release audit without proving delivery.
   [T88 audited artifact release](signing-service.md#artifact-transfer-and-verification)
3. **Guest session.** Serve an inert same-origin landing page and redeem the invitation only
   after explicit action. Use the guest route's fixed purpose, single-company binding and the
   credential worker's preflight before comparing a code. On a single direct session, prepare
   and lock the prescribed company, authority, review and credential chain and exact failure
   budget. Run the local comparison and finish with the exact continuation before any expiry,
   using `lock_timeout=500ms`, `statement_timeout=2s`,
   `idle_in_transaction_session_timeout=1s` and `transaction_timeout=5s`. Enforce the
   worker's monotonic five-second transaction cap, 500 ms from projection to finish submission
   and any earlier credential or operation deadline. No SMTP, Auth or artifact work intervenes.
   A mismatch eligible for charging commits one exact budget event, challenge increment and
   receipt. A match commits the one session and receipt before issuing its scoped cookie.
   Use the cookie for a later protected POST with a newly locked session comparison. On an
   uncertain commit resolve only the pinned fixed outcome through a fresh qualified connection.
   A lost session reply never yields a replacement cookie. [T88 guest compare and finish](signing-service.md#locked-guest-verification) ·
   [T88 receipt recovery](signing-service.md#code-verification-receipts)
4. **Issuer job.** The effect process claims committed, explicitly approved work under a live
   lease and resolves the exact manifest and slot. Through its private interface, the isolated
   issuer checks the supervisor epoch, active owner-authorized version, independent checkpoint,
   key binding, live attempt, certificate pin and slot. Only the issuer opens the qualified
   bundle and matching secret for that slot. Do native work with bounded resources and no open
   database lock over that work. Recheck the exact fences at stage, receipt, assembly, release
   and publication. Commit the full internally verified set before publication and apply the
   separate audited release gate for a download. An expired claim, invalid slot, unavailable
   issuer or certificate transition yields no partial publication or linked approval closure.
   [Issuance and publication](signing-activation.md#issuance-and-publication) ·
   [Provider outcome recovery](signing-provider.md#outcomes-and-retry-behavior)

## Activation, rollback and walkthroughs

- **Release gate for both profiles.** Build and test the broker and ingress routing, auth handoff,
  signing roles and command migrations, T87 diagnostics, T101/T113 physical driver and commit
  semantics, guest metering and receipt recovery, review and release paths, and the T64 owner,
  control, journal and issuer behavior independently. Then qualify the integrated stack. Missing
  mTLS, direct primary, exact ACLs, safe diagnostics, effective Auth attestation or the
  maximum-size transport leaves affected signing operations unavailable. A Vercel-only ingress
  or a managed project lacking the required controls supports the ordinary app while signing
  is closed. If certificate control, the independent journal, provider or issuer is unavailable,
  stop the dependent jobs and keep unresolved effects fenced. Already committed exports can use
  historical public evidence only through their qualified authorization and audit path.
- **Change and rollback.** Disable affected admission first, drain calls and fence jobs and
  old issuer processes, and reconcile known and uncertain commits using exact durable evidence.
  Keep the transition journal, permanent key bindings and custody independent of database
  restore. A primary restore or software rollback cannot lower an activation generation,
  reopen an uncertain transition or make a retired key usable. Preserve committed history,
  receipts and product audits. Requalify network, image versions, settings, roles, Auth,
  timing and custody before reopening. Readiness reports fixed capability status. Keep the
  ordinary app available wherever the service dependencies permit it.
- **M4 isolated demo.** Use only fictional Lumen data, local Auth, fake mail and fixture
  certificates. Demonstrate explicit approval, ordered two-director email-code and consent,
  committed closure of the linked approval, independent verification of the exported PDF,
  rejection of a changed journal event and inability to open sealed content with the database
  and master key alone. Exercise viewer-only secure send, inert scanners, standard and sealed
  maximum frames, one-byte overflow, mobile and keyboard use, wrong recipient and revocation,
  expiry across a lock wait, and download cancellation. Keep maximum-size transport checks
  distinct from small T74 synthetic render controls and prove pre-render rejection outside
  the isolated sandbox's budget. Inject a lost commit reply, a failed final slot and a lost
  checkpoint acknowledgment. Delay the `commit-armed` acknowledgment past its deadline
  and verify rollback without commit dispatch, continued closure and fenced reconciliation
  before reopening. Verify exact receipts and no early disclosure, duplicate effect or
  partial closure. The current CI covers the synthetic ACL proof, signing components,
  database tests and browser suites. The complete signing demo depends on the integrated
  lanes and their future qualification. [M4 exit test](ROADMAP.md#m4-signing-owner-review) ·
  [T88 qualification plan](signing-service.md#qualification-before-activation)
- **M9 clean deployment.** Have a new operator deploy from the README on each proposed profile
  and complete the walkthrough. Record exact builds, plan and runtime limits, canonical
  origin and aliases, spoofed ingress checks, routing and mTLS denials, effective primary and
  Auth privileges and settings, logging sink results, maximal uploads and downloads under
  concurrency and actual CPU/memory, lease and timeout behavior. Qualify the supported standard
  subset with the patched dependencies, exact renderer page evidence and bounded private scratch.
  Confirm independent custody
  and restore boundaries, and demonstrate recovery with the old issuer fenced and incomplete
  transitions closed. Capture fixed evidence and capability status only. Exercise safe
  disabled behavior for every failed check. [M9 exit test](ROADMAP.md#m9-hardening-and-release)

These documents introduce no runtime configuration, dependencies or licence changes. The proposed
deployment uses the existing qualified signing components subject to their redistribution terms.
[OpenSSL notices](signing-runtime.md#update-and-redistribution) ·
[PDFBox notices](signing-pdfbox.md#licences-and-notices) ·
[Renderer notices](signing-renderer-runtime.md#inputs-and-notices)
