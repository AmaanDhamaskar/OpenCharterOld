# 0033 Sealed confirmation and recipient access

| Field | Value |
| --- | --- |
| Status | proposed |
| Date | 2026-12-26 |
| Task | [M4-T11](../tasks/M4/M4-T11-sealed-finalization.md) |

## Context

An instance certificate in sealed mode signs a browser-reported digest.
The server can verify recorded authority and issuance. Signers must verify
the content in their browsers. [ADR 0027](0027-signing-boundaries.md) defines
the human and recipient boundaries, and [ADR 0028](0028-signing-pdf-tools.md)
defines the PDF and issuance-token verification profile.

## Decision

- Apply the [draft validator](../signing-plan.md), the
  [placement check](../signing-placement.md) and the
  [document grant validator](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/ead20adafba547de4c2c62598bad0963210c4ff8/docs/signing-grants.md)
  to the same immutable review. Require full preview and download access
  to every reviewed PDF for every sealed signer and live administrator
  access to the full set. Check before upload and before each release.
  Narrower standard assignments and standard viewer-only delivery retain
  their own paths. A future narrower sealed profile requires separately
  isolated artifacts and decryption material.
- Freeze a trusted event head and count after all individual signatures.
  Pin the exact candidate set and the prior send, consent and signature
  receipts. Re-verify each signer for the final attempt and collect their
  own explicit candidate confirmation and a separate current administrator
  authorization. A fresh attempt after candidate or certificate replacement
  requires fresh final confirmations. Changed reviewed inputs require a
  new review and send. Preserve the exact director appointment, contact
  revision and recipient bindings from ADR 0027 through closure.
  [Signing workflow](../signing.md#seal-the-exact-browser-prepared-pdf)
- Issue only for the authorized ordered slots under one fenced attempt.
  Publish only the complete set. Recipient verification matches the covered
  PDF bytes, the full canonical serialized `/Contents` token including
  its delimiters and padding, and the pinned leaf to the authenticated
  issuance receipt for the exact slot. Evaluate whole-file integrity and
  certificate trust separately. [PDF contract](../signing-pdf.md#bind-each-download-to-authorized-issuance)
- Separate browser-held PDF and field content from company-protected
  [delivery and signing metadata](0035-signing-metadata.md). Use neutral
  landings with invitation fragments. Give mandatory notice before
  access, disclose private signing evidence and keep truncated analytics
  on a separate tracking and retention path.
  [Guest credentials and evidence](../signing.md#guest-credentials-and-evidence-privacy)

## Two-signer acceptance case

1. Prepare two supported one-page synthetic PDFs. Give each ordered signer
   `preview-and-download` grants for both exact source versions. Assign
   signer A a signature field on the first PDF and signer B a field on the
   second. Authorize the send. Require that B cannot sign before A and that
   neither can confirm a final candidate before both signatures commit.
2. After B signs, pin both candidates and the frozen prefix. Expire A's
   signing session. Give each signer a new attempt-specific invitation and
   verification code. Require both signers to view both candidates and
   individually confirm the same manifest. Use separate administrator
   sealing approval. Check that appended views and confirmations preserve
   the frozen head and count and that no recipient sees the other's private
   routing data or certificate evidence. Omit any one final confirmation
   or the administrator authorization and require zero issuance.
3. Stop the issuer after the first eligible slot commits. Confirm that no
   final PDF or certificate is released and no linked approval closes.
   Retry under the same current authorization and get the identical first
   token and receipt, then issue the second. Verify each completed download
   against its own slot. Substitute another valid token from the same leaf
   over the same covered bytes and require issuance verification to fail.
4. Repeat with a narrowed or revoked grant before issuance or publication,
   a director contact revision change, an expired attempt, and a certificate
   replacement. Confirm denial under the invalid authorization. For a
   certificate-only change, keep the original signatures and obtain new
   confirmations for the replacement attempt. Test disjoint, preview-only
   and viewer-only sealed plans and require rejection before upload.

## Consequences

Sealed mode stays off by default. Integration must implement and qualify
the separate normalized and candidate payload purpose bindings, the exact
artifact mappings, the audit and retention paths, the constrained issuer
and independent browser verification before enabling sealed issuance.
The [PDF limits](../signing-pdf.md#isolation-and-bounds) apply alongside the
authenticated formats. Document the browser trust limits in the guest
flow. This documentation adds no runtime configuration, dependencies
or licence changes.
