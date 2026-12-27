# Embed the issued PDF seal

The internal `embedIssuedPdfSeal` step implements in-place token replacement for
the standard worker and sealed browser paths in
[ADR 0028](decisions/0028-signing-pdf-tools.md). Call it inside the bounded,
offline job with the immutable PDF Blob from
[`freezePdfBlankCandidate`](signing-blank-candidate.md).

## Supply the authorized inputs

- Retain the exact frozen candidate by attempt and document slot. Pass the
  expected candidate byte length and whole-file SHA-256 from that frozen record,
  and the expected covered-byte SHA-256 and profile from the authorized
  candidate and authenticated receipt. Keep these expectations independent of
  the Blob supplied for embedding.
- Supply the issuer's exact serialized token, the expected serialized-token
  SHA-256 from its receipt, and the exact DER bytes from the independent
  validator. Verify that the receipt, issuer result and validated DER belong
  to the authorized company, envelope, review, finalization, ordered document
  slot, manifest and pinned certificate. Sealed assembly also requires the
  authenticated complete result set and a live authorized assembler.
- Pass the authorized mode and the remaining output-set byte allowance. Apply
  any lower job or authenticated-payload allowance to that budget. Enforce the
  ordered set and page budgets, encrypted framing overhead, isolation,
  deadlines, concurrency and lifecycle cleanup at the caller.

## Verify and embed

The helper checks the actual Blob size before reading bytes and applies the
lower of the remaining allowance and the [mode's artifact cap](signing-limits.md).
It privately snapshots the bounded token and DER views before asynchronous work,
then checks the token against [T19](signing-reservation.md). It reopens the exact
blank candidate with [T40](signing-pdf-coverage.md), measures its covered and
whole-file hashes, and resolves the one canonical blank reservation through the
PDF structure. Stream payloads remain opaque.

Only the validated reservation changes in the private output copy. The helper
freezes the completed file in a new Blob and reopens it through T40 to compare the
coverage, reservation bounds, token digest and every byte outside the reservation
against the candidate and trusted inputs. It returns the checked Blob and the
covered, token and whole-file SHA-256 values. The completed whole-file hash is a
separate measurement for the completion record. A previously filled PDF fails
the blank check. A retry of the same authorized operation can reopen the original
blank Blob. The caller remains responsible for retry authority and publication.
The helper returns fixed errors and clears its mutable working buffers. Keep
temporary parser copies confined to the disposable job and keep input bytes,
digests and diagnostics out of logs.

## Independent release checks

Use separate gates for current authority and receipt authentication, CMS
integrity over the actual covered bytes, the pinned leaf and certificate trust.
Qualify independent PDFBox comparison of the sole seal and the token boundaries
in the deployed runtime. Bind each download to the
[authenticated issuance and artifact evidence](signing-pdf.md#bind-each-download-to-authorized-issuance)
and compare a fresh read with the completion record before presenting a verified
export.

This change adds no configuration, dependencies or package exports. The helper
and tests use AGPL-3.0-or-later. The synthetic candidates reuse the existing
qualified MIT-licensed writer fixture. Browser integration requires a secure
context for platform Web Crypto.
