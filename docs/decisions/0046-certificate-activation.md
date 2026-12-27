# 0046 Activate a qualified document seal certificate by deployment owner decision

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T64 review](../reviews/tasks/M4-T64.md) |
| Proposed by | M4-T64 executor |
| Task | [M4-T64](../tasks/M4/M4-T64-certificate-activation-contract.md) |

## Context

SIG-6 permits a company to install its own document seal certificate. SIG-7 requires evidence
for each completed PDF. Offline preparation and a successful CMS qualification establish a
candidate's technical suitability. Selection is a deployment decision. A current workspace
administrator separately authorizes the exact envelope to be sealed.

## Decision

Use a trusted offline console with fresh authentication of the named local owner account
and a dedicated Ed25519 approval key. Provision the exact canonical Ed25519 SubjectPublicKeyInfo
DER as the public-key pin outside the application and accept signatures only under that pinned key
and the provisioned approval profile. For the offline software profile, use Node's platform
`node:crypto` signing and verification with the algorithm parameter set to `null`. Protect the
software key in offline owner custody. A deployment may provision a profile requiring
hardware-backed user verification.
[Node signing](https://github.com/nodejs/node/blob/v24.23.0/doc/api/crypto.md#L6584-L6635) ·
[Node verification](https://github.com/nodejs/node/blob/v24.23.0/doc/api/crypto.md#L6719-L6775)

Require the owner to compare every candidate field and commitment with independently retained
qualification evidence before confirming the exact deployment, company, purpose and history
versions. Bind the signed decision to the confirmed leaf pin and expiry, protected bundle,
certificate set, seal profile and qualification report. The deployment control service imports
the authenticated, time-bounded record and records an append-only change receipt.
Set up explicit per-company selections and keep the bundle and passphrase in separate deployment
custody outside Supabase.

Validate the authenticated owner decision and exact scope and predecessor before issuer-side
candidate requalification. Before private issuer access, atomically reserve the owner-authenticated
leaf public-key identity in the deployment-wide journal across all companies. Bind requalification
to the exact reservation, owner decision and staged bundle and secret versions. Qualify capacity
on a fixed internal input and discard the CMS output. Recheck the binding under the company and
certificate state locks. Keep the reservation through reconciliation and make the key binding
permanent on commit. Release an uncommitted reservation only after a verified, durable abort.

Use one supervised issuer per deployment. Give each certificate change exclusive scoped gate
ownership from admission closure through drain, requalification, commit and independent
checkpoint persistence. Hold publication and assembly release admission through commit and
assembler response admission respectively. A change advances a monotonic generation and fences
unfinished attempts. Arm the primary commit in independently durable transition evidence first.
A restore to the preceding checkpoint with an unresolved commit remains closed until the
outcome is established. The control service and issuer retain separate restricted identities.
Verify completed exports against their historical leaf, exact issuance receipt and current
export authority. Evaluate offline trust separately under the verifier's policy.

## Relationship to prior decisions

| Decision | Contract |
| --- | --- |
| [0027 Signing authority](0027-signing-boundaries.md) | Keep explicit send, consent and sealing decisions and company-scoped authority checks. Owner activation only enables a credential to be selected by the scoped issuer. |
| [0028 PDF tools](0028-signing-pdf-tools.md) | Preserve the dedicated document key, common PDF coverage contract, private digest-only issuer and independent token, CMS and trust checks. |
| [0033 Sealed finalization](0033-sealed-finalization.md) | Preserve exact candidate confirmation and separate administrator sealing approval. Rotation fences a pending attempt and its private partial results. Use fresh final confirmations and approval for a replacement attempt. |
| [0039 Instance certificate](0039-instance-certificate.md) | Setup prepares the default self-signed candidate. The owner explicitly activates it under the same boundary as a qualified replacement. |
| [0040 Bundle inspection](0040-bundle-inspection.md) | Authenticate and inspect the entire eligible PKCS#12 structure in the isolated native process before selecting the key. |
| [0041 Certificate policy](0041-certificate-policy.md) | Re-evaluate the eligible key, path, time and leaf pin. Qualification includes the exact CMS reservation and is separate from both owner authorization and offline trust. |

## Consequences

Certificate access requires implementation and synthetic qualification of the
[owner procedure and controls](../signing-activation.md#synthetic-qualification-before-enabling-access).
The owner provisions the console, trust key, clocks, isolated issuer, control service and secret
custody before any rollout. Any deployment that cannot fence key operations and enforce company
scope leaves issuance disabled. This documentation changes no runtime configuration or licences
and introduces no dependencies.
