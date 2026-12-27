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

Qualify the exact bundle and path before approval. Apply authenticated PKCS#12 inspection,
leaf and path policy and CMS capacity qualification. The trusted qualification process records
the protected bundle's SHA-256, exact public certificates and their set commitment, leaf pin and
expiry, `pdf-seal-v1` profile, pinned runtime and policy versions, evaluation time and capacity
result in an immutable protected report. Before staging, retain that evidence and a SHA-256
digest of the exact report bytes through an authenticated handoff into owner-controlled custody
independent of the staging operator and channels. Keep the passphrase and private key out of this evidence.

Before asking for confirmation, the console displays the operation, configured deployment ID,
exact immutable company ID, purpose `document-seal`, expected preceding history version and new
version. For setup and replacement it also displays the candidate's SHA-256 leaf DER fingerprint,
leaf expiry, protected bundle SHA-256, exact certificate set commitment, seal profile and report
SHA-256. Commit to the certificate set by hashing the canonical length-delimited sequence of exact
DER certificates in leaf-to-root order. The console recomputes the commitments from the exact
candidate inputs, including the protected bundle as opaque bytes. The owner compares every
displayed candidate field and commitment with the independently retained qualification evidence,
then explicitly confirms. Reject missing, ambiguous or mismatched evidence and any change between
comparison, confirmation and signing. A different bundle, certificate set or report requires
fresh qualification evidence and confirmation, even with the same leaf. For retirement and
revocation, display and confirm the exact target historical version and pin.

Sign the same confirmed fields in a canonical record with a fixed activation purpose and format
version. Include the owner key identifier and approval profile, a freshly generated operation ID,
a bounded acceptance interval, approval time and reason code. The software credential uses
ordinary Ed25519 signature verification under the pinned key after fresh owner authentication and
explicit confirmation. At first setup, use expected history version zero and generation one.
Imports check the registered owner key, exact scope and all signed qualification commitments,
even if the operation ID was previously accepted. Issuer-side requalification follows the
[installation sequence](#installation-and-concurrency). A replacement uses a new dedicated key
and fresh passphrase.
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
the same deployment. Derive the key identity as SHA-256 over canonical SubjectPublicKeyInfo
DER for the qualified RSA public key. Use the profile's single encoding of its public parameters
so a reissued certificate or different encoding of the same key has the same identity. Derive it
from the exact public leaf authenticated by the signed pin and certificate set. Reserve that
identity across the whole deployment before issuer-side private use and record its permanent
company binding in protected deployment history at activation. Retirement or revocation leaves
the binding in force. The prepared self-signed instance certificate can be the initial selection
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
   custody channels. Freeze the staged version pair in the private installation record with
   the signed decision and prior qualification commitments. Staging does not grant issuer
   access. Before requesting issuer-side requalification, the control service authenticates
   the signed owner record against the provisioned key and profile and verifies its time
   window, exact deployment, company, purpose, pin and qualification commitments. On the
   verified writable primary, check the exact predecessor and proposed next version under
   the company and certificate state locks described below. For retirement or revocation,
   also verify the exact target version and pin. Let an authenticated replay of an already
   accepted identical operation recover only its protected receipt. Conflicting reuse of an
   operation ID or a stale predecessor for a new operation fails before issuer work. Release
   the preflight locks before acquiring transition ownership.
2. Acquire exclusive transition ownership from the single deployment-managed issuer supervisor
   for that scope. The owner of the transition holds a fenced supervisor token from before
   closing admission through drain, requalification, primary commit, reconciliation and
   persistence of the independent checkpoint or verified abort. A competing change waits
   without closing or reopening the gate and repeats the locked checks when it acquires
   ownership. New work, including issuance, publication and assembler release, needs
   supervisor admission for the scope and current generation. Take the primary locks for
   gated operations and locked rechecks only after acquiring the corresponding admission or
   transition token. Admitted operations require a live supervisor epoch and recheck primary
   state against the independent checkpoint under the scope lock.
3. Close admission for the scope and drain or cancel existing admissions before starting the
   change. Reap the entire native process tree before it can proceed. If the issuer is
   unreachable or the old supervisor is uncertain, keep admission closed. A replacement
   supervisor starts closed and proves the old supervisor and its children are gone or fences
   their hosts from execution, the custody stores, the transition journal and primary writes
   before recovering ownership. A database lease alone cannot fence a key already in memory.
   Expiry uses the same gate. The deployment's authenticated incident controller can latch an
   immediate admission closure on suspected compromise and terminate cancellable work,
   including work admitted by a transition in progress. Persist the incident latch outside
   the primary through the supervisor's incident control path. Check it before admitting
   requalification and dispatching a change commit. The pending owner-authorized revocation
   may proceed under exclusive transition ownership with admission closed. An ordinary
   transition cannot clear the latch. Keep issuance closed until the revocation is recorded
   and reconciled.
4. With the gate closed, repeat the primary preflight on the signed decision and predecessor
   under the locks and release them before native work. Persist the independent pending
   transition before requesting staged key access or making primary writes. For setup and
   replacement, authenticate the public leaf and certificate set against the signed qualification
   commitments and derive the key identity without opening the staged secret. Record the pending
   entry and reserve that identity in a single deployment-wide journal operation. Require durable
   acknowledgement of the exact reservation before invoking the private issuer path.

   Setup and replacement permit a single bounded requalification per transition attempt. The
   issuer checks the authenticated control request, live supervisor token, locked predecessor,
   pinned owner decision, scope, clock and exact live reservation before resolving the staged
   material. Check the protected bundle's commitment before opening the secret or importing the
   bundle. In the isolated issuer, match the exact authenticated certificate set and leaf to the
   owner commitments and derive the imported key's identity from its public parameters alone. Require both leaf and key to
   match the reservation before running private-key checks or signing.
   Verify the supplied path, pin, time, runtime and policy before the qualification signature.
   Repeat CMS capacity qualification using the 32 binary bytes of SHA-256 of the ASCII string
   `OpenCharter document-seal capacity qualification v1` with no line ending. The issuer supplies
   this input internally and accepts no document, manifest or caller digest. Discard the CMS
   bytes in the isolated process. Return only an authenticated private result binding the outcome
   to the exact reservation, attempt, supervisor epoch, owner operation, signed decision, prior
   report, scope, predecessor, leaf pin, certificate set and bundle commitments, immutable bundle
   and secret versions, runtime, policy, profile and qualified time. Keep the result out of the
   issuance and receipt paths. Retirement and revocation require no candidate key access.
5. On the verified writable primary, start a Read Committed transaction. Take the
   [T51 company row lock](signing-contact-history.md#transaction-contract-for-the-signing-service)
   first in its own statement. Resolve trusted scope in fresh statements after the lock. In
   issuance and publication, take the existing membership and authority locks next. Lock
   scoped certificate state before locking the envelope and attempt. A certificate change
   takes the company and certificate state locks without deriving authority from workspace
   membership. Revalidate the owner decision, scope, time window, expected predecessor and
   version, pending transition, exact live reservation, key-to-company binding, custody
   versions and authenticated requalification result under those locks. Discard a result if any
   bound input, qualified time, eligibility, reservation or supervisor ownership is stale. Append
   history, register the key identity with a deployment-wide uniqueness constraint for activation,
   and atomically compare and advance the scope state. Replacement activates the new version and
   retires the prior active version in the same transaction. Retirement of the active version
   leaves the scope inactive.
   Revocation permanently bars the target version from key use, even if it was already retired.
   Clear the selection if the target was active. Keep the current selection if it was inactive.
   Every change advances the generation and fences unfinished attempts and assembly
   authorizations pinned to the preceding state.
6. Before dispatching commit, durably arm it in the independent transition journal with any
   required reservation still live. Bound the journal acknowledgement deadline and roll back
   if it expires. After commit, reread the verified primary and require the exact operation,
   generation, active version, pin, record commitment and key binding, as applicable. Persist
   the committed transition and matching checkpoint together with any new permanent key binding
   in independent custody before releasing transition ownership or reopening admission.
   Reopen only for a reconciled, eligible active selection and in the absence of an unresolved
   emergency closure. An ineligible or inactive scope denies new issuance. After a failed
   installation of a known committed version, the owner can approve a fresh replacement at a
   greater generation. Remove superseded private material from runtime custody after all
   processes stop. Apply the retirement or incident policy to separately controlled backups.

### Independent transition evidence and recovery

Keep an append-only, durable transition journal and monotonic checkpoint in deployment control
custody outside the database and its restore domain. Protect them against stale replacement
and allow writes only by the fenced transition owner. Provision and verify a scoped genesis
checkpoint at generation zero before initial setup. The pending entry binds the transition
attempt and supervisor epoch to the exact owner operation, decision commitment, preceding
checkpoint, proposed change, resulting generation and selection, and staged custody version
identifiers when applicable.

Keep the deployment-wide key registry in the same independent custody. It contains pending
reservations and all permanent bindings, including retired and revoked versions. Before
reserving, verify the registry and protected primary history agree about committed ownership
of the identity. An atomic journal operation checks for an existing binding or reservation and
records the new reservation with the pending entry. This serializes requests across all
companies and purposes under the fenced deployment supervisor. A permanently assigned key or
a competing reservation denies private issuer access. Recheck the live reservation at native
private-use admission and enforce a single invocation per attempt. Bind the reservation to the
key identity, exact deployment, company and purpose, decision, predecessor, attempt, supervisor
epoch and immutable bundle and secret versions. Fail closed on missing, stale or divergent registry
or reservation evidence. Return a fixed denial without disclosing another company's binding.

The `commit-armed` entry also binds the intended history record commitment, exact primary
transaction identity and any required reservation. Require durable acknowledgement of that
entry before releasing `COMMIT` to the primary. Without acknowledgement, keep the gate closed,
cancel the primary transaction without dispatching commit and reread the independent journal.
Primary updates and independent checkpoint writes are separate operations.

Reconcile a crash or lost reply under exclusive ownership, with the gate closed and the old
writer fenced. Recover the exact protected receipt from the verified writable primary when its
committed history matches the independent armed entry. Match the scope, decision, predecessor,
record commitment, resulting state, custody and any required key reservation and binding.
Finalize the checkpoint and convert the reservation into a permanent binding in the same
durable journal update before reopening.

Reopen the preceding selection only if the verified journal proves commit was never armed, or
independently retained evidence establishes a definitive rollback for that exact transaction
on the original verified primary. For example, durably record the terminal rollback acknowledged
on the original verified session when the fenced sender never dispatched commit. In either case,
first ensure no former writer or in-flight transaction can still commit the change or use the key.
Verify that the primary matches the preceding checkpoint and durably record the abort and release
of any reservation together before reopening. An exact unexpired decision may then retry from its
original predecessor with a fresh transition attempt and reservation.

On failover, retain the exact reservation until the fenced replacement supervisor reconciles it.
A timeout, lost acknowledgement or primary restore cannot release or transfer an unresolved
reservation. Deny competing use across the deployment until commit or abort is proved.

A lost commit reply can leave an armed transition and the preceding checkpoint. A primary
restored to that checkpoint can lack the history row even when the original commit succeeded.
A missing row, disconnected client, replacement primary or matching preceding generation is
insufficient proof of abort. Keep admission closed on missing or divergent evidence, an armed
transition of unknown outcome, an unknown supervisor or custody version, or a checkpoint
that cannot be reconciled. Recovery requires independent evidence of the exact outcome and
matching primary history and selection. A fresh owner record cannot clear the unresolved
transition or roll back the checkpoint. Recover public history and completed exports through
the existing authorization and audit controls using historical public certificate material.
Former signing keys remain outside that path.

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
expiry and revocation against the primary and scoped records. Confirm that the committed key
binding matches independent evidence for the exact scope and version. Also check live approval,
fence, grants, confirmation receipts and exact ordered slot and digest. Keep the supervisor
gate across the pre-call check, the bounded native operation, and settlement or discard of
output. Use short database transactions for these checks and receipt commits, with no
database lock held across native work. The native process independently checks the exact
bundle, chain, time, expected leaf pin and bound public-key identity with the qualified verifier
before using the key.
Return only a fixed failure on mismatch, timeout or lost authority and discard uncommitted
output. An exact retry can recover a committed slot result only within the same still-valid
attempt. The committed receipt binds the exact CMS bytes and canonical token digest to the
authorized covered digest, scope, review, manifest, version, pin, generation, attempt and slot.

Recheck the live fence, certificate state, authority, grants, time and complete ordered
receipt set before authorizing assembly, at each assembler release or retry and again in the
publication transaction. Hold the same scoped supervisor admission from before the primary
checks through publication commit and outcome resolution, or through the assembler access
audit commit and response admission. Serialize release authorization and publication with
changes to certificate state under the scope lock. Resolve the assembler session and commit
its required access audit before release. Check the generation and live gate at the response
handoff, atomically with admission of the response, and suppress any handoff still pending
when closure starts.

The supervisor orders closure and the final permit to dispatch publication commit. Once
closure starts, new publication and release requests fail even if the old generation is
still current on the primary. Revoke admission for work that has yet to dispatch commit
and roll it back. A commit already dispatched under a live permit may settle. Hold its
admission until the outcome is known, keep responses fenced and let the certificate change
proceed only after all prior admissions settle. An unknown commit outcome keeps admission
closed pending reconciliation. A pre-closure commit that settles successfully preserves
its completed export.

A change invalidates earlier assembly authorization for further releases or publication, even
when the assembler already has a copy. An invalidated attempt exposes no partial results,
publishes no mixed-version set, and creates no completion certificate, completion journal
entry or linked Governance closure. Preserve committed prior slot receipts as restricted
evidence and deny their reuse. For a certificate-only change with the reviewed inputs still
current, retain the original signature and consent receipts. Start a new attempt with the
active version, collect fresh sealed confirmations and require fresh administrator sealing
authorization. Changed reviewed inputs require a new review and send.

## Historical verification

Continue serving committed exports through a live, authorized and audited download. Resolve
certificate material from the completed slot's historical version and pin. Return the
committed exact token and covered-byte digests, scope and artifact bindings through the
export's authenticated evidence projection. Verify the canonical token, exact covered bytes,
CMS leaf and whole file against their own authenticated receipts.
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
| Initial setup and replacement | Use a disposable encrypted software owner key with fresh local authentication and confirmation. Qualify synthetic leaf A for fixture company A, compare every signed candidate commitment with the independently retained evidence and approve version 1. Deny access before approval. After activation persist the signed owner record, active pin and history, then complete a separately approved envelope with exact slot receipts. Replace with qualified leaf B at version 2. Verify that a single primary transaction retires A and records B, while independent evidence arms the commit before dispatch and advances the checkpoint after primary reconciliation. Verify one exact replay receipt and reject replay with changed data. |
| Owner preflight and requalification | Submit missing, spoofed and expired owner records, valid records for the wrong deployment or company, stale or downgraded predecessors, wrong purpose or pin, unapproved profiles, missing confirmation, stale reauthentication, fallback from required hardware verification and prepared material from a caller with only workspace, Agent or issuer authority. Instrument the issuer and assert zero staged secret opens and native signing calls. With a valid decision, reject arbitrary qualification input, swapped bundle, secret or chain, changed runtime or policy, certificate expiry and untrusted clock evidence. Verify that only the fixed digest reaches the qualification signer, an oversized CMS fails without a history write, and successful or failed qualification emits no CMS or issuance receipt. Change a bound version or time check after requalification and require the locked acceptance to fail. |
| Same-leaf substitution at confirmation | Use two otherwise qualified candidates with the same leaf and expiry but different protected bundle bytes or certificate sets. Present the substituted candidate against the first report. Vary the bundle, certificate set, profile and report commitments individually, including a report issued for the same leaf. Refuse confirmation and produce no owner signature on any mismatch or on a change after comparison. |
| Deployment-wide public-key reservation | Present an already assigned key to another company under both the same leaf and a new certificate for that key. Include a key whose certificate is retired or revoked. Assert zero staged secret opens and private native calls. Race two companies qualifying a previously unassigned key. Pause the winner after reserving and again during reconciliation. Assert only the exact winning request can reach the signer, and attempts with a substituted key, custody version, reservation or supervisor epoch fail before private use. Lose the reservation acknowledgement, then test an armed commit with a lost reply and a restore to the preceding checkpoint. Deny competing use while the outcome is unknown. Verify that an exact reconciled commit retains the binding permanently and only a durable verified abort allows a fresh reservation after the old issuer is fenced. |
| Overlapping transitions and emergency closure | Pause a transition after drain, before primary commit and during independent checkpoint persistence after commit. Attempt a competing transition during each pause. Assert one transition owner, no early reopen, and a fresh predecessor check before B can proceed. Latch emergency closure while the revocation transaction is paused before commit. Attempt publication and assembler release and pause earlier requests immediately before commit dispatch or response handoff. Deny new requests, roll back unsubmitted publication and suppress pending responses while the primary still shows the old version. If publication already dispatched commit under a live permit, settle it before the change can commit. Check that a concurrent ordinary transition cannot clear the incident latch. |
| Installation and recovery | Kill staging or the qualification child, and lose connection before the journal arms commit. Reopen the preceding selection only after durable abort evidence and fencing the old writer. Lose the commit acknowledgement after the primary commits, then restore the primary to the preceding checkpoint so the history row is absent. Assert that the armed journal entry survives and blocks all issuance, release and publication until the exact committed history and checkpoint reconcile. Also test loss of the journal's arm acknowledgement, write failure after primary commit, missing or divergent independent evidence and supervisor failover with live and fenced old processes. Verify no duplicate history, no fallback and one identical activation receipt after recovery. |
| Rotation during multi-document issuance | Complete only slot 1 under A, then replace, retire or revoke A with slot 2 awaiting issuance. Race the change against a running native process, staging, assembly delivery and final publication. Old children finish or are reaped before the change, fenced writes and retries fail, and recipients and assemblers receive no partial result, token or receipt. After replacement, fresh confirmations and approval produce both slots under B. Complete a separate publication before the change and confirm it remains downloadable. |
| Historical download | Download the first envelope after replacement with original pin, version and receipt digests. Show verification with an explicit fixture anchor and unknown trust without one, then record revocation of A and check the trust result separately. Deny a different valid CMS token, wrong slot, current instead of historical leaf, and a different company's artifact or history. |
| Isolation and CI | Test RLS and all role grants, configured workload identities, primary and scope checks, exact history CAS, cancellation and both commit orderings. Assert expiry while waiting, a clock rollback, entrypoint isolation and zero exposure of synthetic bundle, passphrase, key, document or digest markers in logs, traces or artifacts. On native Linux x86-64 and arm64 run the signing and PDFBox qualification and exact CMS receipt tests. Run frozen install, lint, typecheck, unit tests, offline evals, isolated database races and browser flows. |

This specification adds no runtime settings, components, dependencies or licence changes.
Provisioning the owner approval key, clock policy, issuer and control identities and independent
custody is implementation work. Reuse the existing [OpenSSL runtime and Apache-2.0
notices](signing-runtime.md#update-and-redistribution).
