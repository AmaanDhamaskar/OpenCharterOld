# Activate or replace a deployment document seal certificate

Preparation produces candidate material for an owner decision. This contract defines the future
authorization and recovery path for initial activation, replacement, retirement and revocation.
Issuance access stays disabled until the implementation passes the checks below.
[Decision 0046](decisions/0046-certificate-activation.md)

## Owner authorization

The deployment owner uses a named local OS account on a trusted, offline Linux console. The
owner-only console requires fresh local OS reauthentication and explicit confirmation for
each decision. Use a dedicated Ed25519 approval key held in offline owner custody. For the
self-hosted baseline, use a software key in an encrypted owner-only store with a separately
held unlock secret. Use the platform cryptography implementation and a fixed, versioned
activation-record signature profile. Keep the key out of operator, issuer, application
and workspace custody. Provision its exact canonical SubjectPublicKeyInfo DER as the
verification pin, along with the owner identifier and required approval profile, out of band
in deployment-managed, read-only configuration before first use. Additional hardware-backed
user verification can be required by deployment policy.
Pin that requirement at provisioning and reject missing proof, an unapproved key or profile,
and any fallback to a software-only approval. Only the deployment's infrastructure owner
can change the trust configuration through a separately audited provisioning change.

The pinned owner key authenticates offline decisions carried between systems. An operator
can prepare and stage a candidate. Workspace sessions, administrator roles, application
or Agent credentials, prompts, uploaded files and caller assertions confer no owner authority.

Before asking for confirmation, the console displays the operation, configured deployment ID,
exact immutable company ID, purpose `document-seal`, expected preceding history version, new
version, 32-byte SHA-256 leaf DER fingerprint and candidate expiry. The owner checks that
fingerprint against the independently retained public leaf from qualification, then explicitly
confirms the displayed record. Reject implicit confirmation, ambiguous encodings, wildcards
and a missing or mismatched pin. For retirement and revocation, display and confirm the exact
target historical version and its pin, plus the expected current history version. The owner
signs a canonical record with a fixed activation purpose and format version. It covers those
fields, the owner key identifier and approval profile, a freshly generated operation ID,
a bounded acceptance interval, approval time and reason code. The software credential uses
ordinary Ed25519 signature verification under the pinned key. The trusted console enforces
fresh owner authentication and confirmation before use of that credential. Setup and replacement
also bind the protected bundle's SHA-256, the exact supplied certificate set, the chosen
`pdf-seal-v1` profile and the prior qualification report digest. At first setup, use expected
history version zero and generation one. Imports require the registered owner key and exact
scope, even if the operation ID was previously accepted.

Qualify the exact bundle and path before approval. Apply authenticated PKCS#12 inspection, the
leaf and path policy at the evaluation time and CMS capacity qualification. Record the public
leaf, the exact chain, the pinned runtime and policy versions, the evaluation time and the
capacity result in the protected report. Match those values on import and rerun policy, pin and
capacity checks on the staged material in isolation. A different protected bundle or chain
requires new qualification and confirmation, even when its leaf is unchanged. A replacement
uses a new dedicated key and fresh passphrase.
[Certificate preparation](signing-certificates.md#check-seal-eligibility) ·
[CMS bounds](signing-cms.md#inputs-and-output)

Use a deployment-managed UTC clock at the offline console, control service and issuer. Check
each clock against a deployment-approved time reference before admitting operations, record the
measured uncertainty and check for backward jumps against elapsed monotonic time. Set an
explicit deployment limit for uncertainty and duration of clock qualification. Require the full
uncertainty interval to fall within the relevant approval window and, for key use, within every
supplied certificate's validity interval. Compare the service and issuer time bounds before
private use. Missing, expired or inconsistent clock evidence closes the gate. Use the primary's
qualified clock for acceptance and signing event timestamps and retain the recorded owner
decision time separately. The CMS time comes from the issuer clock. These are deployment audit
times. [Offline trust](#historical-verification)

## Scope and custody

Maintain one history and at most one active selection per deployment, company and purpose.
Every state change consumes the next history version, including retirement and revocation of
an inactive version. An activation's history version also identifies that certificate version
for its lifetime. Every company requires a separate decision and a dedicated leaf key, even on
the same deployment. Register a SHA-256 digest of the leaf's DER SubjectPublicKeyInfo against
its company in protected deployment history. Enforce the unique binding during acceptance so a
new certificate for the same key cannot evade the cross-company check. The prepared self-signed instance certificate can be the initial selection
for one company. A company with no active selection has no issuance path. Bind the deployment
ID outside the application and resolve the exact company and purpose from stored authority.
Derive the issuer selection from the scope and active record. Closing a company's access cannot
select a certificate from another company or deployment.

Keep the protected bundle in an immutable, restricted issuer-side store and its passphrase in
an independently authorized secret store. Give only the isolated issuer access to both for
validated operations, with separate provisioning permissions and private descriptors for the
short-lived native process. Use a dedicated issuer workload identity, separate from the web,
general worker and database effect lanes. Qualify a dedicated execute-only issuer login and
verified direct PostgreSQL primary connection for authority checks and receipt commits, as
proposed for the private issuer lane in [T88](tasks/M4/M4-T88-signing-service-authority.md).
Give the deployment control service its own workload identity and restricted database login
with execute on certificate change functions only. It applies verified offline owner records
and has no issuance, bundle or passphrase access. The issuer login cannot apply owner records
or update certificate selection. Supabase may store opaque version identifiers, scoped control
evidence and public certificate history.
Bundle bytes, passphrases, private keys and custody locators stay outside Supabase. Keep them
out of application builds, browser traffic, logs and artifacts.
[Process and secret isolation](signing-cms.md#requirements-for-the-later-worker)

Keep append-only activation and status records. The protected record includes the verified
owner approval and qualification commitments, acceptance time, scope, action, predecessor,
resulting version, leaf pin, replacement or target version, operation ID and outcome. The public
certificate history consists of the exact historical leaf and chain, pin, profile, validity
interval and relevant activation, retirement and revocation status and times. Release only the
projection relevant to the reader's authorized completed export. "Public" describes certificate
material. There is no unauthenticated catalogue, cross-company lookup or publication of the owner
identity, company directory, custody metadata, internal reasons or completion evidence. CMS
embeds the certificate set in every distributed PDF. Inspect all names, serials, extensions and
other certificate metadata before approval. Require document-seal identities suitable for
disclosure to recipients, free of personal data and confidential labels.

## Installation and concurrency

1. Stage an immutable bundle version and matching secret version through their independent
   custody channels. Persist a private pending installation record with the signed decision and
   qualification commitments, and verify the staged material. The current selection continues
   until the deployment control service admits the change. Staging and qualification grant no
   issuance authority.
2. Use one deployment-managed issuer supervisor for key use and certificate changes. Its gate
   spans the bounded lifetime of every native process for the affected scope. To apply a change
   close admission first, then wait for a current child to finish or terminate it and reap the
   entire process tree. Keep admission closed until recovery if process termination is uncertain.
   An unreachable issuer or uncertain old supervisor keeps the gate closed. Before restarting
   on another host, prove that the old process tree is gone or that its host has been fenced
   from executing and from both custody stores. A database lease alone cannot fence a key
   already in memory. Use the same gate for expiry, revocation and retirement. On suspected
   compromise, close the gate promptly, terminate active work and keep it closed pending the
   owner's recorded revocation.
3. On the writable primary, start a Read Committed transaction and take the
   [T51 company row lock](signing-contact-history.md#transaction-contract-for-the-signing-service)
   first, in its own statement. Resolve the trusted scope in fresh statements after the lock.
   In issuance and publication transactions, take every membership and other authority lock
   in the existing order, then lock scoped certificate state before locking the envelope and
   attempt. Activation takes the company lock and certificate state lock without deriving
   any authority from workspace membership. Check the signed decision, exact predecessor,
   pinned deployment and company, purpose, qualification, time window and expected version. Append the history
   and atomically compare and advance the scope state. Replacement activates the new version
   and retires the prior active version in the same transaction. Retirement of the active
   version leaves the scope inactive. Revocation permanently bars the target version from
   key use and records its status even if it was already retired. Clear the selection on
   revocation of the active version. Keep the current selection when revoking an inactive version. Every change advances the generation
   and fences unfinished attempts and assembly authorizations pinned to the preceding state.
   Treat closed-gate or unavailable state as a fixed private operation failure.
4. Require a confirmed commit and a primary reread matching the exact operation, generation,
   active version and intended pin. Persist the confirmed generation and record commitment
   in durable deployment custody independent of the database before opening admission. Reject
   stale database restores, divergent history, unknown configuration generations and replacement
   of any staged bundle or secret version. Keep the gate closed when the independent checkpoint
   is missing or cannot be reconciled. Disallow fallback to an old credential. After a failed
   installation of a committed version, the owner can approve a fresh replacement at a greater
   generation. Superseded private material is removed from runtime custody after all processes
   stop. Apply the retirement or incident policy to separately controlled backups.

Use the pending installation record to reconcile crashes and lost replies. If no change
committed, leave unverified material staged without issuance access, and allow the same exact
unexpired owner decision to be retried using its original predecessor. Reopen the preceding
selection only after proving the proposed change did not commit and clearing the pending
installation. A pending revocation for suspected compromise keeps the gate closed. If the
matching history record committed, recover that exact record, verify custody and advance the
independent checkpoint before reopening. An identical replay returns the original protected
receipt without changing selection. A reused operation ID with conflicting inputs or a
stale predecessor for a different operation fails. On any disagreement, keep issuance disabled
until the operator can reconcile the durable records under owner control. Recovering public
history or an export never requires an old private key.

## Issuance and publication

The current envelope administrator separately approves sealing the exact manifest under the
recorded certificate version and its leaf pin. Sealed mode also requires attempt-specific
candidate confirmations from each required signer. Bind receipt and attempt to the company's
current history generation and the pinned certificate version. Record the separate send
decision, required consent and signature receipts and frozen event prefix as defined by the
signing contract. Owner activation by itself creates no envelope approval or generic signing
capability.
[Manifest and issuance](signing-pdf.md#manifest-and-issuance)

At claim, immediately before every private slot operation or recovery of a committed result,
and before staging the result, check current certificate generation, version, pin, eligibility,
expiry and revocation against the primary and the scoped records. Also check live approval,
fence, grants, confirmation receipts and exact ordered slot and digest. Keep the supervisor
gate across the pre-call check, the bounded native operation, and settlement or discard of
output. Use short database transactions for these checks and receipt commits, with no
database lock held across native work. The native process independently checks the exact
bundle, chain, time and expected leaf pin with the qualified verifier before using the key.
Return only a fixed failure on mismatch, timeout or lost authority and discard uncommitted
output. An exact retry can recover a committed slot result only within the same still-valid
attempt. The committed receipt binds the exact CMS bytes and canonical token digest to the
authorized covered digest, scope, review, manifest, version, pin, generation, attempt and slot.

Recheck the live fence, certificate state, authority, grants, time and complete ordered
receipt set before authorizing assembly, at each assembler release or retry and again in the
publication transaction. Serialize each release authorization and publication with changes to
certificate state under the same scope lock. Resolve the assembler session and commit the
required access audit before release. Check the generation at response admission and cancel
pending delivery if the gate closes. A change invalidates an earlier assembly authorization
for further releases or publication, even when the assembler already has a copy. Only a
publication committed before the certificate change remains completed. A change mid-attempt
exposes no partial results, publishes no mixed-version set, and creates no completion
certificate, completion journal entry or linked Governance closure. Preserve committed prior
receipts as restricted evidence and deny their reuse. For a certificate-only change with the
reviewed inputs still current, retain the original signature and consent receipts. Start a new
attempt with the active version, collect fresh sealed confirmations and require fresh
administrator sealing authorization. Changed reviewed inputs require a new review and send.

## Historical verification

Continue serving committed exports through a live, authorized and audited download. Resolve
certificate material from the completed slot's historical version and pin. Return the committed exact token and covered-byte digests, scope and
artifact bindings through the export's authenticated evidence projection. Verify the canonical
token, exact covered bytes, CMS leaf and whole file against their own authenticated receipts.
Show integrity, issuance binding, whole-file match and certificate trust separately.

Suitability is an offline policy and capacity check. Activation is the deployment owner's
authorization to use a suitable key in scope. Offline verifier trust requires an independently
accepted pin or root, applicable policy, validity and revocation evidence. An embedded chain or
a signed owner decision supplies neither external trust nor trusted timestamp evidence. A
self-signed leaf ordinarily has unknown trust without explicit policy. Known revocation
affects trust under the verifier's policy. Unknown revocation status is undetermined where
evidence is required. Retiring, revoking or replacing a key preserves the exact previous export
and its evidence. A verifier never uses the new leaf to verify an older export.
[Independent download verification](signing-pdf.md#verify-a-downloaded-pdf-independently)

## Synthetic qualification before enabling access

Implement and run the following with disposable material, isolated local Supabase, the packaged
issuer and the supported browser builds. Existing preparation, policy and CMS fixtures verify
components. The future activation implementation must pass the end-to-end cases here as well.

| Case | Required result |
| --- | --- |
| Initial setup and replacement | Use a disposable encrypted software owner key with fresh local authentication and confirmation. Qualify synthetic leaf A for fixture company A, independently check its pin and approve version 1. Before approval deny issuance. After activation persist the signed owner record, active pin and history, then complete a separately approved envelope with exact slot receipts. Replace with qualified leaf B at version 2. The single transaction retires A, records B and advances the checkpoint. Reject replay with changed data and log only fixed synthetic outcomes. |
| Unauthorized and substituted input | A workspace administrator, Agent, issuer, unauthenticated operator, spoofed owner key and wrong-company owner record cannot activate. Reject a missing confirmation, stale reauthentication, fallback from a required hardware policy, unapproved profile, stale predecessor, downgrade, unknown purpose, incorrect pin, substituted chain, bundle or secret, duplicate leaf-key reuse, changed runtime or profile, unqualified CMS length, and expired certificates or an untrusted clock. Assert unchanged history, no native signing call and no sensitive output. |
| Installation and recovery | Kill staging, stop a native child, lose the database connection before commit and lose the reply after commit. Exercise stale restore, unavailable independent checkpoint, process fencing before failover and concurrent owner decisions. Before commit the staged candidate stays inactive. After commit recover one identical activation receipt and reconcile before issuing. A stale, split or indeterminate state denies issuance. |
| Rotation during multi-document issuance | Complete only slot 1 under A, then replace, retire or revoke A with slot 2 awaiting issuance. Race the change against a running native process, staging, assembly delivery and final publication. Old children finish or are reaped before the change, fenced writes and retries fail, and recipients and assemblers receive no partial result, token or receipt. After replacement, fresh confirmations and approval produce both slots under B. Complete a separate publication before the change and confirm it remains downloadable. |
| Historical download | Download the first envelope after replacement with original pin, version and receipt digests. Show verification with an explicit fixture anchor and unknown trust without one, then record revocation of A and check the trust result separately. Deny a different valid CMS token, wrong slot, current instead of historical leaf, and a different company's artifact or history. |
| Isolation and CI | Test RLS and all role grants, configured workload identities, primary and scope checks, exact history CAS, cancellation and both commit orderings. Assert expiry while waiting, a clock rollback, entrypoint isolation and zero exposure of synthetic bundle, passphrase, key, document or digest markers in logs, traces or artifacts. On native Linux x86-64 and arm64 run the signing and PDFBox qualification and exact CMS receipt tests. Run frozen install, lint, typecheck, unit tests, offline evals, isolated database races and browser flows. |

This specification adds no runtime settings, components, dependencies or licence changes.
Provisioning the owner approval key, clock policy, issuer and control identities and independent
custody is implementation work. Reuse the existing [OpenSSL runtime and Apache-2.0
notices](signing-runtime.md#update-and-redistribution).
