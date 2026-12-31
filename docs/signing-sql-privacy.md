# SQL diagnostic privacy for private signing writes

A private signing write can disclose protected values in a rejection even when
its input traveled as bound parameters, its content was encrypted and the
database accepted no row. This review covers the SQL storage through migration
05420. The tables stay private. A signing writer requires the boundary below
before service access is granted. See [decision 0058](decisions/0058-signing-sql-privacy.md).

## Private input inventory

Protect tenant and relationship identifiers alongside ciphertext and verifiers.
Treat an identifier as private even if generated randomly or readable by the
participant in another context. Combining identifiers can disclose which people,
documents and actions are associated with a signing or consent.

| Migration and write | Protected inputs and stored values | Native rejection routes and affected values |
| --- | --- | --- |
| [05250 envelope and review](../supabase/migrations/20261201005250_signing_envelope_storage.sql) | Company-key reference, wrapper and key version, sealed derivation parameters, review commitment, lifecycle and review pointer. | Key/mode, review/state or null checks can describe the row. Company/key and exact review pointer FKs expose rejected identity tuples. Unique review positions and envelope/review keys expose identifiers. A state or pointer update can describe the existing wrapper even when the update bound only a state or an ID. |
| [05260 recipients](../supabase/migrations/20261201005260_signing_recipient_storage.sql), [05270 documents and grants](../supabase/migrations/20261201005270_signing_document_storage.sql), [05280 field placement](../supabase/migrations/20261201005280_signing_field_storage.sql) | Wrapped exact delivery contact, principal, contact and assignment IDs, recipient order, document/version IDs, grants, field kinds and geometry. Field rows store placements. Values entered at signing are private payloads. | Shape, routing, role, purpose, page, rectangle and null checks can describe the row. Duplicate assignments, contacts, principals, slots, document grants or placements can disclose keys, including field geometry. Wrong tenant, mode, revision, routing, document version, grant or signer role can disclose the crossed reference. |
| [05290 event canonicalization](../supabase/migrations/20261201005290_signing_event_canonical.sql), [05300 journal and head](../supabase/migrations/20261201005300_signing_event_storage.sql) | Source commitment, previous and current event digests, occurrence time, event type, principal and evidence IDs, sequence and head. | Genesis, digest, head-pair and null checks can describe the event or envelope row. Duplicate sequence or digest-bearing keys can disclose journal state. Crossed review, recipient, predecessor or head references can expose both identifiers and digests. |
| [05310 invitations](../supabase/migrations/20261201005310_signing_guest_invitation_storage.sql), [05320 challenges](../supabase/migrations/20261201005320_signing_guest_challenge_storage.sql), [05330 sessions](../supabase/migrations/20261201005330_signing_guest_session_storage.sql), [05340 limits](../supabase/migrations/20261201005340_signing_guest_limits.sql) | Invitation, challenge and session verifiers, purpose and attempt/assignment IDs, lifecycle and failed-attempt state, rate-limit operation IDs and times. Raw guest tokens and codes stay in the credential handling boundary. | Shape, expiry, null and transition constraints can describe rows on insert and change. Global verifier keys and the open-challenge index can expose a verifier. The challenge-to-invitation FK also keys on the verifier. Recipient and session-to-challenge FKs, one-session-per-challenge and meter keys can expose credential relationships. |
| [05350 address evidence](../supabase/migrations/20261201005350_signing_address_evidence.sql) | Wrapped server-observed address, mode and exact signing event/assignment/evidence IDs. | Wrapper and null failures can describe ciphertext. Duplicate evidence/event keys and crossed mode, review, assignment, sequence, event type or evidence ID can expose the referenced identity. |
| [05360 director contact revisions](../supabase/migrations/20261201005360_signing_director_contact_history.sql), [05370 consent approval revisions](../supabase/migrations/20261201005370_governance_consent_approval_revisions.sql) | Wrapped director mailbox and key version, contact evidence version, consent content commitment, approval/subject IDs, predecessor, authority IDs and grant versions. | Payload, chain, version, identity and null checks can describe the row. Roots and revision positions disclose identity on duplicates. Person, membership reservation, Vault evidence and predecessor FKs can expose crossed tuples or protected history. |
| [05380 consent declarations](../supabase/migrations/20261201005380_governance_consent_requirements.sql), [05390 consent sources](../supabase/migrations/20261201005390_governance_consent_sources.sql), [05400 consent review links](../supabase/migrations/20261201005400_governance_consent_review_links.sql) | Required directors, exact appointment versions, source mode/count and exact Vault version or sealed upload, artifact and encrypted-content binding, reviewer grant, both exact contact/evidence/assignment links and the envelope retirement watermark. | Declaration, source shape, separation and null checks can describe the row. The sealed binding is itself a unique-index key. Other duplicate and FK details can expose approvals, sources, appointment and contact assignments, including a valid ID taken from the wrong tenant or review. Reverse FK checks on referenced objects can disclose the key still in use. |
| [05410 reviewed PDFs](../supabase/migrations/20261201005410_signing_reviewed_pdfs.sql) | Exact source and normalized encrypted frame and frame digest, resource, ciphertext version, sealed upload, key version and document/review identities. | T71 checks required fields and frame/context shape in its insert guard. Native unique keys can still expose slot, resource, ciphertext-version or upload identities. The exact document and envelope-key FKs can expose crossed reference tuples after the guard. |
| [05420 review terms and policies](../supabase/migrations/20261201005420_signing_review_terms.sql) | Purpose/mode, expiry, disclosure, access logging, consent and evidence retention versions, reviewer and sealed assembler grants, and exact optional consent link. | Native shape, null and policy checks can describe rows, including grants and versions. Duplicate terms and policies and crossed review, membership, policy or consent-link FKs expose protected tuples. T77's currentness check is a separate after-insert guard. |

SQL changes to shared parent records such as company keys, membership
reservations, people, appointments and Vault versions also need this treatment
where a signing or consent FK can block the change. Authoring and storage paths
for new projections must apply the same review to their own inputs. Protect
plaintext signing fields, exact mailboxes and addresses, unwrapped keys,
guest credentials and the contents of previews, candidates and completed
artifacts before the SQL boundary. The SQL writer accepts only the bounded
projection the relevant workflow is authorized to store.

## Where the diagnostics are produced

- PostgreSQL can include supplied or existing values in `DETAIL` for native
  `NOT NULL` and `CHECK` failures when the execution principal can see them.
  Active RLS suppresses some row descriptions. Column grants alone do not
  suppress descriptions of columns supplied by that principal. Duplicate
  and referential-integrity errors can include index or reference tuples.
  Missing parents and references to an existing parent from a different
  tenant or revision reach the same FK mechanism. PostgreSQL can similarly
  report keys on the referenced side. Other failure surfaces include generated
  expressions, casts, locks and error context from nested SQL.
  [PostgreSQL 17 executor](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/executor/execMain.c) ·
  [Unique indexes](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/access/nbtree/nbtinsert.c) ·
  [Referential integrity](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/adt/ri_triggers.c)
- Check trigger and function messages independently of constraints. Shared
  history guards, the envelope identity and head guards, guest lifecycle and
  parent guards, the address evidence ambiguity guard, the director and
  Governance authority guards, T71's insert validator and T77's current-terms
  trigger raise fixed primary messages for their explicit rejections. The T56
  retirement trigger derives a watermark and leaves other validation to the
  surrounding write. T71's frame validator fires before its native key and FK
  checks. T77's after-insert guard runs alongside native constraints. A fixed
  message from either guard gives no assurance about earlier or later errors.
  The queries and locks inside any guard can raise their own errors.
- The canonical event helper and `append_signing_event` give fixed validation
  errors for their own checks. Native event insert and head update errors can
  escape the append. `meter_signing_guest_limit` returns fixed budget decisions
  but can still propagate exceptions from locking, its strict read or writes.
  The current declaration/source/link and review-terms lookups and T71
  complete-set gate return ordinary fixed absent/false results for ineligible
  inputs and can still throw on isolation, locking or other database failures.
  Their successful private projections, including head digests and review
  terms, also require access control. Keep strict-parameter printing disabled
  and remove per-function strict-parameter overrides from the writer path.
  [PostgreSQL 17 PL/pgSQL diagnostics](https://www.postgresql.org/docs/17/plpgsql-statements.html)
- Extended-protocol Parse/Bind, parameter input conversion, expression
  evaluation, authorization and resource failures can occur before function
  entry. Invalid text input can appear in the primary error message itself.
  Binding prevents literal SQL interpolation. It provides no guarantee about
  driver output, bind logging, native error fields or primary messages. Native
  protocol errors can still reach the database client with server verbosity set
  to terse. Driver and service handling must discard them.
  [PostgreSQL 17 protocol](https://www.postgresql.org/docs/17/protocol-flow.html#PROTOCOL-FLOW-EXT-QUERY) ·
  [Server log settings](https://www.postgresql.org/docs/17/runtime-config-logging.html) ·
  [Client error serialization](https://github.com/postgres/postgres/blob/REL_17_STABLE/src/backend/utils/error/elog.c)

## Required write boundary

Use one server-only signing command boundary. A dedicated PostgreSQL login
connects through a private, qualified session profile and can execute only
allowlisted operation functions. Keep browser roles, `authenticator`,
`service_role`, general worker clients and Agent paths outside those grants
and keep direct table DML unavailable to all call roles. Use a dedicated
`NOLOGIN`, non-superuser, non-`BYPASSRLS` execution principal, with only the
operation's required privileges and narrowly scoped RLS policies. Retain
existing denies and history guards. A follow-up migration must implement the
private operation grants and enforce tenant scope for the execution principal
without accepting a caller-controlled tenant setting. Pin each privileged
function's search path, qualify application objects and revoke default
`PUBLIC` execution and role membership paths.

1. **Bind a validated request.** Authenticate the caller and derive tenant,
   actor and any verified guest scope from trusted state. Use static SQL and
   real extended-protocol parameters with a qualified driver. Hand the
   function a bounded binary `bytea` request using binary parameter format,
   with fixed argument types and operation names. Validate lengths, encoding
   and shapes before dispatch and decode/cast/validate fields inside the
   protected body. Keep private fields out of identifiers, SQL text, savepoint
   names, connection labels and error strings. Qualify memory and payload
   budgets for exact reviewed bytes. Server validation and authority rechecks
   still govern writes. [PostgreSQL 17 parameterized execution](https://www.postgresql.org/docs/17/libpq-exec.html#LIBPQ-PQEXECPARAMS)
2. **Catch failures where the writes happen.** Keep one transaction and an
   exception-protected PL/pgSQL subtransaction around decoding, authority
   checks, all DML, nested calls and the operation's early integrity checks. Retain Read Committed, company first, the
   exact grants and appointment locks in their specified stable order,
   and the envelope/review, assignment and journal lock protocols.
   Recheck live state in the prescribed separate statements. Force the
   operation's named deferred integrity checks inside the protected body.
   Leave commit-time deadline checks deferred. For [electronic
   consent](signing-electronic-consent.md#private-worker-exchange), finish
   checks the pending-work guard and keeps the deadline trigger queued.
   The worker validates the tentative reply in memory and sends only
   `COMMIT` or `ROLLBACK` next. Running `SET CONSTRAINTS ALL IMMEDIATE`
   after finish would check expiry too early. Treat a commit failure as
   private and withhold success until the original commit is confirmed.
   Preserve the immediate, unique, tenant and history constraints. A rejection rolls back
   all effects in the protected block. Use allowlisted SQLSTATEs and vetted
   static constraint identities only for internal classification when needed.
   Never rethrow a native error, return a formatted database error or emit
   database diagnostics. A handler may publish a fixed outcome code once
   the protected write has rolled back. PostgreSQL `OTHERS` excludes
   `QUERY_CANCELED` and `ASSERT_FAILURE`. Cover them and any failure outside the
   handler, including final commit and connection failures, in the driver.
   [Deferred checks](https://www.postgresql.org/docs/17/sql-set-constraints.html) ·
   [PL/pgSQL exception blocks](https://www.postgresql.org/docs/17/plpgsql-control-structures.html#PLPGSQL-ERROR-TRAPPING)
3. **Suppress server-side diagnostic output before the first private bind.**
   Require `log_parameter_max_length = 0` and
   `log_parameter_max_length_on_error = 0`, `log_statement = none`,
   `log_duration = off`, both duration thresholds set to `-1`,
   `log_transaction_sample_rate = 0` and `log_error_verbosity = terse`.
   Terse drops fields such as detail and context from text log output but
   leaves the primary message and does not control client errors or
   independently configured collectors. Require a DBA-qualified writer
   session profile with `log_min_messages = panic` and
   `log_min_error_statement = panic` on the physical connection to suppress
   ordinary unhandled errors at the source, including pre-entry conversion
   messages. Apply and verify the effective profile on connection startup
   under the dedicated login before transmitting private input, with no
   caller-settable overrides. Disallow driver, pooler, gateway, database
   extension, SQL/audit and infrastructure tracing modes that capture
   payloads, notices, results or error fields. Qualify every enabled sink,
   including structured output, and abort activation if the topology cannot
   enforce the profile and exclude unsafe sinks. Preserve the product's
   committed signing and access audit. Treat operational crash artifacts and
   database administration as separately restricted surfaces. These
   settings do not provide server-log evidence for a deployment by themselves.
   [PostgreSQL 17 logging](https://www.postgresql.org/docs/17/runtime-config-logging.html)
4. **Handle results and commit in the driver.** Disable SQL/parameter/result
   tracing and error-object logging in the client library, middleware, APM
   and job runtime. Discard raw PostgreSQL errors, notices and attached
   causes even during Parse, Bind, Execute or commit. Report only fixed
   operation/outcome codes and bounded operational counters. Avoid logging
   identifiers, content, digests, verifiers, SQL, constraints or arbitrary
   user input. Return an authorized result only after confirmed commit.
   Map expected validation, stale authority and absent/crossed records to a
   fixed rejection without distinguishing a different tenant's existence.
   Stop and roll back on a known rejection. Retry only a known rolled-back,
   transient contention/serialization failure with bounded backoff under
   the same scoped idempotency identity and fresh authority checks. When the
   commit outcome is unknown, discard the suspect connection and resolve the
   exact operation via a tenant-scoped durable receipt on a healthy
   connection before replaying. Re-check current authorization before
   releasing any result. Keep mail, signing and other external side effects
   outside the database transaction and use committed work identities for
   deduplication. A generated verifier, receipt or effect response has no
   authority before commit.

## Verification and activation work

`supabase/tests/signing_sql_privacy.sql` uses independently rolled-back synthetic
fixtures and captures stacked diagnostics inside the database. It checks the
rejection classes for row inserts and changes, cast failures before the
journal function enters, verifier collisions and missing references, T71
crossed document and duplicate artifact keys, and T77 policy references.
It verifies fixed primary messages separately for the envelope identity
trigger, journal RPC, T71 digest validation and T77 expiry trigger. The
native controls report only the count of cases where a marker was detected.
A native diagnostic that stops including the marker remains a valid test
result. The fixture inspects server-side exception fields. It does not
exercise wire-level Bind, inspect server logs or attest effective profile
settings.

Before enabling access, [T88](tasks/M4/M4-T88-signing-service-authority.md) must
choose and qualify the driver, physical connection profile and role setup.
The implementation tasks must create the scoped operation functions and
idempotency/receipt storage, cover shared-parent writes and qualify the
actual production topology. Add isolated qualification for:

- Bound success and rejection paths with synthetic markers through the real
  driver, including malformed input before function entry, caught CHECK,
  NOT NULL, unique and crossed-FK errors, history, expiry and authority
  guards, the T71 guard and T77 write and lookup paths.
- A deferred FK or constraint-trigger failure forced inside the protected
  body, plus commit, cancellation, contention, disconnect and ambiguous
  acknowledgment tests. Check complete rollback, fresh authority checks,
  bounded retries and at-most-once effects under concurrent requests.
- Call-role denials through database and application entry points. Verify
  RLS, tenant/grant lock ordering and immutable history under concurrent calls.
- Fresh and reused physical sessions and every enabled diagnostic sink.
  Check for synthetic markers across server, client and intermediary
  diagnostics, including primary messages, detail, context and parameter
  reports. Keep captures isolated and report only fixed test outcomes.
  Activation requires passing checks for the installed PostgreSQL version
  and configured topology.

T87 adds documentation and a database control only. Deployment configuration,
SQL grants and application behavior require follow-up changes. The
documentation and test use the repository's existing AGPL-3.0 licence and
add no dependencies. [Repository licence](../LICENSE)
