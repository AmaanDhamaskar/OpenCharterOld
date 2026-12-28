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
is a bounded projection from these private sources.

| Evidence | Source and binding |
| --- | --- |
| Primary, target and operation lookup | The verified writable primary, queried under the company and certificate state locks. Resolve exact scoped rows, including the current selection and any historical target. Match the target's exact status, version, leaf pin and key identity to independently retained history at the confirmed checkpoint. Establish operation absence in both the primary and independent journal before attempting it. |
| Checkpoint and transition journal | Authenticated and current data from independent deployment custody outside the primary's restore domain. Match the exact scope, generation, current selection, latest record commitment, last deactivation and the latest revocation generation, certificate version, leaf pin and key identity. Use the provisioned genesis checkpoint for setup. |
| Live transition and incident | The fenced supervisor and authenticated incident controller. The transition binds the exact attempt and supervisor epoch. Resolve the last revocation against the exact checkpoint. An incident latch admits only its exact owner-authorized revocation, with admission closed. A regular change cannot resolve an incident. |
| Prior qualification and stage | Independently authenticated retained report and a trusted, public-only projection of the immutable staged material. Resolve the exact bundle and secret version IDs through their separate custody channels. Inspect the exact public leaf and ordered certificate set before opening the staged secret. |
| Key ownership and reservation | The protected primary key registry and independent deployment-wide journal. Both must prove the canonical leaf public-key identity is unassigned. The pending journal entry holds a durable reservation for the exact transition and key through reconciliation. Permanent assignment survives retirement and revocation. |
| Clock and policy | The trusted [clock adapters](signing-clocks.md) and independent deployment policy. Supply fresh qualified readings, the pinned runtime and policy identities, and the maximum allowed age for the authenticated requalification. |

Use the T25-qualified RSA public parameters to obtain the profile's canonical SPKI key
identity from the exact leaf. A reissued certificate with the same key has the same
identity and cannot qualify for a new activation after that key has been assigned.
Before private access, compare the leaf pin, certificate set, protected bundle, original
report, runtime, policy, profile and every certificate interval. The leaf expiry must
equal the signed expiry. The qualified evidence must establish the applicable revocation
status. Check the whole T105 service and issuer uncertainty intervals against the owner
window and every certificate interval. Retirement and revocation use the control-only
clock check and require no staged key access.

The pending journal entry and reservation commit to the independent checkpoint, next
generation, scope, exact signed decision digest, attempt, supervisor epoch and, for a
selection, the exact material and bundle and secret version IDs. A preflight comparison
carries only the digest of that binding. The issuer still verifies the authenticated
control request, live fence, exact reservation and custody versions before obtaining
private material. Qualify capacity on the fixed internal input specified in the activation
contract and discard the CMS bytes. Associate the authenticated result with the exact
binding and independently observed time of requalification. At locked acceptance compare
the exact result, repeat the preflight checks with fresh measurements and require the
entire requalification interval to precede acceptance and remain within the configured
age bound. Check the elapsed progress between captures in one service, issuer and
observer continuity epoch. The local counters, observer brackets and UTC readings must
agree within their qualified drift and measurement bounds. Keep each full uncertainty
interval for the time-window and age checks. Treat disagreement, missing evidence,
expiry and uncertain outcomes as denials.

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

The helpers receive authenticated evidence from future private adapters. Production
integration must verify the actual primary, source authenticity, exact report and
artifact bytes, revocation and incident evidence, historical journal membership,
supervisor ownership, clock freshness and immutable custody versions before constructing
the projection. Retain and load the intervening history records from protected custody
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
