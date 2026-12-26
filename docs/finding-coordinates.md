# Verified sweep finding coordinates

`recheckFindingCoordinates(proposed, { workspace, input })` prepares the
`p_fact` object for the [T32 finding operations](agent-findings.md). The worker
chooses the workspace from the live job and supplies a fresh
[Equity](integrity-detection.md) or [Compliance](compliance-detection.md) detector
input from its authorized readers. Use a complete ledger snapshot and the
authenticated review receipts for the exact current instrument version. For
Compliance, use the current instant and configured jurisdiction time zone.

The proposed finding can come from an earlier graph step or checkpoint. Pass the
original detector finding with its explanation handled separately. The helper
reruns the relevant detector and requires an exact match, including scope,
severity, source version and, for manual deadlines, phase. It returns `null`
when the proposal cannot be verified or the database contract does not support
its kind. Re-detect from fresh inputs after a source or review change.

For Equity the result contains the full snapshot revision and the exact
six-element detector version array. A term mismatch also includes the verified
field and the full ordered manifest of current review decision IDs, including
dismissals. Only the matching affirmative citations from the detector appear in
the version array. The review receipts provide the full manifest in proposal
index order. For Compliance the result carries the exact occurrence revision and
civil deadline as the version string, plus the verified phase.

T33 reads authenticated plaintext from the caller's audited Vault projections.
It checks the supported ledger term, proposal fields and quotes against exact
page text and relates each citation to its human-confirmed or corrected value.
This helper emits identifiers and bounded coordinates. Quotes, page text,
reviewed values, and explanations stay outside the filing request. The helper
does no I/O. Use it for preview, filing and receipt lookup, including after
checkpoint recovery.

T32 separately checks the live lease, authority, targets, current ledger or
obligation revision, eligible instrument version and ordered clear review
metadata under database locks. The database checks that cited decisions are
affirmative and belong to the version and that the full manifest is current.
Field and quote checks require the authenticated plaintext used by T33.

The helper uses Node 24, the existing OpenCharter packages (AGPL-3.0-or-later)
and Zod 4.6.7 (MIT). It adds no configuration, dependencies, or licence changes.
