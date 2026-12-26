# 0027 Signing authority and content boundaries

| Field  | Value                                              |
| ------ | -------------------------------------------------- |
| Status | accepted |
| Date | 2026-12-26 |
| Decided by | Orchestrator after [M4-T01 review](../reviews/tasks/M4-T01.md) |
| Task   | [M4-T01](../tasks/M4/M4-T01-signing-boundaries.md) |

## Context

An envelope can deliver several PDFs, collect legally significant human
confirmations and provide evidence to Governance or Equity. Recipients may
have no OpenCharter account. Standard delivery lets the deployment open
the contents for authorized processing. Sealed delivery keeps the contents
and key in the participating browsers. The full contract and exit cases
are in [Signing](../signing.md).

## Decision

- Freeze a versioned review of exact sources, documents, fields, recipients,
  order, access, purpose and linked record state. A current administrator
  records an explicit send or share decision for that version. Dispatch
  rechecks the decision, authority and source before any delivery. Changes
  to reviewed inputs require a fresh decision.
- Separate member grants, recipient verification and each human
  confirmation. Guests prove control of one intended mailbox for one
  envelope purpose. Verified view, electronic consent and signature
  confirmation are separate steps. Persist hashed invitation and session
  verifiers and keyed one-time code verifiers. Get an explicit guest
  action before consuming the invitation or issuing a challenge.
  Fragment-based landing routes for signing and secure send supersede
  the signing and viewer path-token examples in the
  [web application architecture](../ARCHITECTURE.md#12-web-application).
  Secure send grants viewer operations only. The built-in adapter handles
  authorized provider operations. The signing service owns decision and
  authority checks and the evidence trail. External adapters stay
  disabled and the Agent has no signing or delivery tools.
- Restrict access to company-scoped RPCs with RLS. Commit transitions with
  append-only evidence and exact idempotent receipts. Establish a
  trusted event head and count for a completion certificate. Protect
  identities and provenance independently of optional viewer analytics.
- Wrap each standard envelope key with the company key. Keep sealed mode
  off by default. Accept sealed content through a direct browser path
  that encrypts before upload and uses an out-of-band passphrase. Keep
  sealed material out of the Vault and all indexing and Agent paths.
  The initial sealed signing profile requires a common document access
  set for the administrator and all required signers before upload and
  at release. Each reviews and explicitly confirms the same frozen
  candidates after the signing confirmations. The administrator records
  a separate sealing authorization. Restrict the certificate operation
  by envelope, approved revision, document slot, digest, certificate and
  completion attempt. Match the exported PDF's digest and certificate to
  the authenticated issuance evidence for its exact slot.
- Bind each director required by the Governance approval revision to
  their current authoritative contact version and exact recipient
  assignment in the immutable review. Mailbox verification supplies
  evidence for that binding. Recheck the binding through signing and
  atomically with closure. If a contact changes, keep the approval
  pending and require a new review and send decision. A signed pending
  grant can supply a transaction proposal for separate Equity review.
  A signed packet for an already posted award adds evidence to that award.

## Consequences

The instance seal attests to an exact PDF digest under the configured
certificate. Standard finalization can verify the PDF derived from the
approved sources. Sealed finalization relies on authorized browser code
and human review for that connection. The server can verify its own
receipts and certificate operation. The sealed review tells users who
can see delivery metadata, what they need to recover their files and why
a trusted browser and available passphrase matter. Keep sealed issuance
unavailable until the constrained certificate operation and independent
browser verification are demonstrated.

Recording a signature or a completed consent preserves corporate evidence.
Posting an Equity change still requires its own current administrator
decision and the existing Equity posting operation. Use the reviewed
[M2 grant handoff](../grants.md#draft-grant-packets), [Equity approval boundary](0013-equity-boundaries.md#who-may-do-what)
and [M3 authority and evidence constraints](0026-agent-integration.md).

The proposal changes documentation only. It introduces no runtime settings,
dependencies or licence changes. See [configuration and verification](../signing.md#configuration-and-verification)
and the [PDF tooling task](../tasks/M4/M4-T03-pdf-toolchain.md).
