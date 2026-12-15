# Import an OCF file set

Open `/equity/import` in the intended company. A company administrator or a member with Equity
scope can submit an import. Select the official OCF v1.2.1 manifest and each sibling JSON file
listed in it. Use the original, unmodified files so their manifest checksums still match.

Select up to 64 UTF-8 JSON files, including the manifest, with up to 8 MiB per file and 16 MiB
in total. Use portable names of up to 128 characters with a `.json` extension. Names must be
unique even when compared without case. The importer reads the supplied files only. Archives,
paths outside the file set, missing or extra files, and duplicate object IDs are rejected.
The package parser also enforces the ledger and import metadata limits.

Imports create the first revision of an empty ledger. Once the company has posted a revision,
the import cannot replace it, append to it or merge conflicting IDs. A proposal retains the
issuer, exact decimal strings and import metadata from the validated package. The worker
revalidates the package and resulting ledger before it records the proposal.

A current administrator opens the pending request at `/equity/review` and checks the exact
objects, ledger consequences, completed financings and transaction evidence before approving
or rejecting it. The import supplies no vault instrument or consent links. The review shows
missing evidence separately from the administrator's posting decision. Approval uses the
existing atomic posting operation. Rejection closes the request without a ledger write.

Clear the selection to cancel before submission. An interrupted upload can leave the outcome
unconfirmed if the submission reached the worker. In that case, keep the submission ID and
ask an administrator to verify the authorized review record before submitting again. An
absent pending request alone does not establish the outcome.

The same-origin `POST /api/equity/import` upload accepts a bounded UTF-8 JSON descriptor line
with the ordered file names and byte lengths, followed by the original file bytes in that
order. The manifest is first. The route checks the page's grant and ledger selection with
the current session and submits through [the T77 entry point](equity-submission.md). The
submission ID stays fixed for the current selection on explicit retries after confirmed
pre-dispatch failures. No dependencies or configuration were added. The web route uses the
existing Next.js 16.4.6 and Zod 4.6.7 dependencies (MIT) and the pinned official OCF schemas
under their existing Schema and Documentation License.
