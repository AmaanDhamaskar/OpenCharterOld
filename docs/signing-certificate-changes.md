# Evaluate a scoped document seal certificate change

The private signing helpers compare a [verified owner decision](signing-owner-verification.md)
with evidence for one deployment, company and document-seal purpose. They return an
immutable preflight comparison, a proposed transition, a matching protected receipt or
a fixed `null` denial. The helpers do no I/O and make no changes to certificate state.
The [activation contract](signing-activation.md) defines the control and issuer boundaries.

## Inputs and sequencing

The owner record must be the immutable object returned by the private T104 verifier in
the same process. A copied record cannot substitute for verification. Verify the record
again at process boundaries using the independently provisioned owner identity.
Use `preflightCertificateChange` before staged issuer access and
`proposeCertificateChange` with fresh evidence for locked acceptance. Evidence
combines bounded projections from these private sources and checked report handles.

| Evidence | Source and binding |
| --- | --- |
| Primary, target and operation lookup | The verified writable primary, queried under the company and certificate state locks. Resolve exact scoped rows, including the current selection and any historical target. Match the target's exact status, version, leaf pin and key identity to independently retained history at the confirmed checkpoint. Establish operation absence in both the primary and independent journal before attempting it. |
| Checkpoint and transition journal | Authenticated and current data from independent deployment custody outside the primary's restore domain. Match the exact scope, generation, current selection, latest record commitment, last deactivation and the latest revocation generation, certificate version, leaf pin and key identity. Use the provisioned genesis checkpoint for setup. |
| Live transition and incident | The fenced supervisor and authenticated incident controller. The transition binds the exact attempt and supervisor epoch. Resolve the last revocation against the exact checkpoint. An incident latch admits only its exact owner-authorized revocation, with admission closed. A regular change cannot resolve an incident. |
| Prior qualification and stage | Authenticate the retained report and its digest from independent owner custody. Obtain the stage projection and measure the exact protected bundle independently of the reports. Resolve the immutable bundle and secret versions through their separate custody channels. Inspect the public leaf and ordered certificate set before opening the staged secret. |
| Revocation status | Obtain current evidence for the exact scope and certificate path from the deployment-approved revocation source at both gates. Supply it separately from the native reports. |
| Staged qualification | Authenticate the issuer result and its report digest for the exact pending binding and the matching qualified issuer reading. Independently confirm its live attempt, epoch, reservation and custody versions. |
| Key ownership and reservation | The protected primary key registry and independent deployment-wide journal. Both must prove the canonical leaf public-key identity is unassigned. The pending journal entry holds a durable reservation for the exact transition and key through reconciliation. Permanent assignment survives retirement and revocation. |
| Clock and policy | The trusted [clock adapters](signing-clocks.md) and independent deployment policy. Supply fresh qualified readings, the pinned runtime and policy identities, and the maximum allowed age for the authenticated requalification. |

For setup, replacement and reactivation, call the [T140 reader](signing-qualification-report.md#private-typescript-interfaces)
with the retained bytes, independently authenticated digest and independently configured
runtime and policy pins. Supply its in-process result as `candidate.approved.report`.
The helper checks the result against all signed candidate fields, including leaf expiry,
and against `candidate.approved.material` and `candidate.approved.qualifiedAtMs`. The
original digest stays in `material.qualificationReportSha256` and the original evaluation
time stays in `candidate.approved.qualifiedAtMs`.

Supply the independently observed leaf, ordered certificate set, canonical SPKI key
identity, certificate intervals, runtime, policy, profile and original report binding
in `candidate.staged.material`. Supply the independent measurement of the immutable
protected bundle as `candidate.staged.measuredBundleSha256`. The stage and bundle
measurement must agree with the checked retained report and the owner decision. A reissued
certificate with the same key has the same identity and cannot qualify for a new activation
after that key has been assigned. Supply `candidate.revocation` with the current clear
status bound to the exact scope and certificate set. Check the whole T105 service and issuer
uncertainty intervals against the owner window and every certificate interval. Retirement
and revocation use the control-only clock check and require no staged key access.

The pending journal entry and reservation commit to the independent checkpoint, next
generation, scope, exact signed decision digest, attempt, supervisor epoch and, for a
selection, the exact material and bundle and secret version IDs. A preflight comparison
carries only the digest of that binding. The issuer still verifies the authenticated
control request, live fence, exact reservation and custody versions before obtaining
private material. Qualify capacity on the fixed internal input specified in the activation
contract and discard the CMS bytes. Authenticate the issuer's qualified outcome, exact
binding, fresh report digest and corresponding clock evidence before supplying the result.
Pass the T140 result from the fresh bytes and authenticated issuer digest as
`stagedResult.report`. Continue to supply the original material commitments in
`stagedResult.material`.

Locked acceptance repeats preflight with current measurements, checks the issuer binding
against the live transition, and compares both checked reports for the exact candidate,
including the lifetime CMS capacity bound. The fresh evaluation milliseconds must equal
the authenticated T105 issuer capture's corrected UTC nanoseconds rounded down to whole
Unix seconds and converted to milliseconds. Use the reading captured for this
qualification, before advancing it to the comparison instant. Require the full qualified
intervals to precede acceptance and remain within the configured age bound, including the
issuer capture interval. Check the elapsed progress between captures in one service,
issuer and observer continuity epoch. The local counters, observer brackets and UTC
readings must agree within their qualified drift and measurement bounds. Keep each full
uncertainty interval for the time-window and age checks. Treat disagreement, missing
evidence, expiry and uncertain outcomes as denials. The staged commitment includes
`freshQualificationReportSha256` and `freshQualifiedAtMs` alongside the original
material, exact binding and clock evidence. The proposal carries only the commitment.

## State proposals and replay

Setup requires the provisioned generation-zero state. Replacement retires the exact
active version and selects the new version in one proposal. Reactivation requires a
confirmed inactive checkpoint after retirement or reconciled active revocation and
uses all the setup qualification and reservation checks. Retirement requires the exact
active target version and leaf pin. Revocation permanently marks the exact target as
revoked, clears the selection when it targets the active version and preserves any
different active selection. The latest revocation stays in the checkpoint until a newer revocation replaces it.
Incident evidence binds its resolution to the exact confirmed checkpoint. Every accepted change consumes one
generation. Historical certificate versions and material remain available for protected
verification of previous exports. Without a new selection or deactivation, a newer
generation must record an inactive-target revocation at that generation. Deactivation
and revocation markers must describe a reachable sequence of certificate changes.
When a generation can only contain an inactive-target revocation, it consumes a distinct
eligible retired version. A retained target must still be available after accounting for
those changes. A version recorded as revoked in either checkpoint marker cannot be
presented as retired. A candidate or inactive target must have a different leaf pin and key
identity from the current selection and the latest revoked certificate. The lookup
still authenticates the target's full history, including earlier revocations.

The proposal binds the entire predecessor and successor checkpoints, the bounded
selection and status changes, the exact signed owner decision digest, the pending
transition and any staged requalification. The internal commitments use domain-separated SHA-256 of JSON with sorted object keys
and canonical decimal strings for integer time evidence. The decision commitment hashes
the exact signed ASCII bytes. These digests identify evidence for comparison and require
authentication by the adapters that supply it.

For replay, compare the exact protected primary receipt with its independently retained
commitment. The independent lookup binds the receipt to the exact confirmed current
checkpoint. Reconstruct the history commitment from the stored predecessor, exact
decision digest, transition binding, requalification commitment, selected certificate
and historical status change. Check those facts against the verified signed operation,
candidate leaf or exact target, and generation.

If the receipt successor differs from the current checkpoint, supply every intervening
history record in generation order. Each record's predecessor must equal the preceding
checkpoint, including its history digest. Check the transition and recompute its
successor commitment using the retained canonical decision fields and receipt. Use
`advanceReceiptAncestry` in batches of one to eight records, starting at the receipt
successor and continuing from the returned in-process handle. Pass the finished handle
as the third argument to `preflightCertificateChange` or the fourth argument to
`proposeCertificateChange` for replay. The handle retains only the start and end
checkpoint commitments. They must match the receipt successor and the freshly confirmed
tip exactly. If the tip advances, check the additional records before retrying. Retained
canonical fields reconstruct the exact decision bytes committed by each link. The replayed owner
decision still requires T104 verification. Historical receipts can be recovered after
the original approval window once the journal is reconciled. Conflict on the operation
ID fails.
An armed commit with an unknown outcome blocks even when a restored primary matches the
preceding checkpoint or has no operation row. Reconcile the original commit or obtain
durable definitive abort evidence before proceeding. The helper never releases a
reservation or assumes rollback from an absent row.

## Integration boundary

Call these helpers from the authenticated private control service. Production
integration must verify the writable primary and its locked rows, independent checkpoint
and journal membership, authenticated owner custody for the retained bytes and digest,
and immutable stage and bundle measurement from their separate custody sources. Verify
the issuer result's authenticity and exact attempt, epoch, reservation, custody versions,
report bytes and clock exchange before passing the checked handle and bounded result
to the helper. Verify current revocation and incident evidence, supervisor ownership
and clock freshness before each gate. Retain and load the intervening history records from protected custody
in bounded batches. The primary and independent confirmations must come from their
respective sources. Acquire exclusive scoped transition ownership, close and drain
admission, and acquire the documented primary locks in order. Revalidate under the
locks. Before dispatch, durably arm the exact commit in independent custody. Atomically
append history and the protected receipt, permanently register the key when selected,
and compare and advance the primary state. Independently reconcile and persist the new
checkpoint before reopening admission or retiring a reservation.

A proposal has no issuer permit or envelope authority. Issuance and publication still
require live scoped admission, the current eligible certificate and the exact prior
envelope administrator approval. Keep raw certificates, protected bundle bytes,
passphrases, keys, secret locators and diagnostic evidence out of proposals and logs.
These internal helpers add no settings, dependencies or licence changes.

## Standard finalization

Verify the stored [T251 manifest](signing-standard-manifest.md) with
`checkStandardSealManifest` while consuming the original T223 candidate set.
Load the stored digest independently of the records used to recompute it. The
handle identifies one exact manifest, standard attempt, ordered slot set and
qualification. A failed or retired consume discards the handle. The handle
is local to the process and carries no authorization. After a process boundary,
the deployment must obtain the authenticated original inputs and repeat the
T251 check with a fresh checked T223 set for the same frozen attempt.

Call `runStandardSealPhase` for each slot claim, private use, recovery and
staging, assembly authorization, slot opening and release, and publication preparation,
commit and handoff. The request must come from the authenticated private
operation and the separately recorded administrator authority. It carries the
exact finalization purpose, deployment and company, manifest, attempt,
operation, supervisor epoch and slot when applicable.

- Acquire or reenter the original scoped admission through the deployment's
  qualified supervisor before locking or reading primary state. Authenticate
  both workload identities, the original admission and its bounded validity,
  and check the original operation, phase, generation, epoch and scope on the
  supervisor. The local helper compares the supervisor's bounded projections.
  The supervisor arbitrates phase consumption and denial across processes.
- On the verified writable primary take the documented company, authority,
  scoped certificate, envelope and attempt locks in order. Read the current
  eligible selection and recorded T151 receipt under the locks, together with
  the permanent deployment-wide key binding. Recheck the original attempt,
  administrator approval and authorities, grant, fence, exact slot and receipt
  evidence required for the phase. Use short checks for native operations and
  keep publication checks and commit on the same physical primary transaction.
- Independently authenticate the monotonic checkpoint, journal, recorded
  receipt commitment and permanent key assignment outside the primary restore
  domain. If the current tip is newer than the certificate's selection record,
  supply the checked receipt ancestry from that record to the tip. Verify the
  recorded owner approval again with T104 and resolve the exact immutable
  bundle and secret versions from separate custody sources. Verify the bundle
  and public certificate facts without opening the secret. Supply separately
  authenticated current incident and exact certificate-set revocation status,
  and the known settlement of earlier work. Armed, superseded or unresolved
  transitions, divergent records, absent custody and scoped closure deny use.
- Supply independently pinned runtime and policy identities and a qualified
  freshness bound for the current primary and independent observations. At
  dispatch, use fresh authenticated T105 clock evidence, including the paired
  issuer reading before native use. The full uncertainty intervals must fit
  inside the attempt, admission, certificate path and observation windows.
- The supervisor's dispatch callback runs at the point of use. Serialize the
  live check and phase consumption with cancellation and emergency closure
  before invoking it. Start only the authorized operation from that callback.
  For publication commit, present the distinct, original, one-use permit
  bound to the same admission, attempt, operation, epoch and physical
  transaction. Recheck it immediately at dispatch and roll back if closure
  wins. If dispatch wins, hold the admission through definitive settlement.
  Keep admission closed and suppress handoff on an unknown outcome. Reconcile
  against the original transaction, and gate pending assembly or publication
  handoffs atomically with response admission.

The helper returns a fixed denial on check failures and adapter errors. The
synthetic tests simulate independent custody, authenticated primary reads,
supervisor ordering and settlement. Production release requires those
qualified adapters, authenticated and independently reconciled custody, the
deployment clock policy and supported native issuer checks in the
[activation contract](signing-activation.md). The existing deployment gates
govern enablement. These helpers add no settings, licences, dependencies or
public package exports.

### Grant finalization

Consume the original T283 set with `checkGrantSealManifest` and supply the
independently retained T284 version 2 digest. A successful consume returns a
private handle for the selected posted or pending origin, checked instrument,
party binding, ordered slots, attempt, deployment and qualified certificate.
The handle keeps a private commitment to the exact T276 roster that passed
the manifest check. Both manifest consumption and dispatch validate the
bounded T275 protected contact wrappers before serializing the roster
commitment. The handle carries neither approval nor a permit.

Use `runGrantSealPhase` with the exact profile and separate sealing approval
operation ID. Bind both fields to the original supervisor admission and the
distinct one-use publication commit permit. Every grant phase uses the
standard certificate selection, retained receipt ancestry, independent
checkpoint, custody, revocation, supervisor and T105 clock checks.

At dispatch, the qualified adapter supplies the current authenticated
approval, the original member session and current administrator membership,
the original send, envelope and source authorities, and the exact live T276
roster rows for the locked attempt. It authenticates the recorded human
confirmation and live membership, Auth and session state under the required
locks and fences. The approval binds the manifest, original freeze,
deployment, service versions, profile, exact origin and instrument
commitments, party commitment, ordered slots, nonce and certificate
selection. It carries its own operation, evidence ID and bounded lifetime.
The gate compares these records with the checked handle and includes the
live session, approval and roster freshness limits in the dispatch clock
window. Current roster checks compare the authenticated T276 rows with the
original checked roster commitment and borrow no additional keys.

After a late cancellation, the supervisor denies dispatch before any
private effect. A commit that has already started retains the original
admission and transaction through definitive settlement. If the outcome is
uncertain, block handoff until reconciliation confirms the transaction.
Maintain this ordering for each publication and assembly operation.

Tests consume real synthetic posted and pending T283 PDF sets with T284
and exercise T151 recorded selection and revocation ancestry through the
shared gate. The primary, independent custody, human approval, current party
rows and supervisor are synthetic adapters. Production use requires those
authenticated adapters and the existing activation and deployment checks.
The grant gate adds no settings, dependencies, migrations or public
package exports. The licence is AGPL-3.0-or-later.
