# Select evidence for a native Equity proposal

Each proposed transaction can link an exact instrument version and an exact corporate
consent version. Each choice is optional and can be removed independently. The
administrator's later approval authorizes posting to the Equity ledger. Corporate
consent is recorded through its own evidence.

## Load a page

Call `listEquityEvidenceChoices({ selection, page }, signal?)` on the web server.
Use the current [T80 bound Equity selection](equity-reading.md) and omit `page` to
start at page zero. The helper rechecks the signed-in actor, company, grant and
ledger revision and requires authority to propose an Equity change. An
authenticated, RLS-scoped metadata query returns up to 20 choices and the next
page number if another choice is available. It reads only nonprivileged Equity
versions in the selected company. Older accessible versions appear in creation
order, with version UUID as the tie-breaker. If the Data API caps a response,
the helper reads additional numeric windows to fill the same 20-choice page.

Render `EquityEvidencePicker` with the page's `items` as `choices` and the returned
`nextPage`. The two keyboard-operable fields distinguish documents by title and
document UUID, and versions by version number. Render one picker per transaction
and keep its `selected` pair in the form. Handle `onSelectionChange` and
`onPageChange` in the native form. An existing selection remains visible when
another page is open. Use the same T80 selection for each page and reload on
a changed selection. Keep the selection, titles and references in the authorized
form and request bodies. The server queries use numeric windows and fetch only
metadata.

## Verify and submit

Supply only `{ documentId, versionId, page }` for a chosen version and explicit
`null` for an omitted kind. Derive the transaction IDs from the server's native
proposal objects. Build the choice array in that same order. Match each form
entry to the transaction it belongs to in trusted server code.

```ts
// One transaction with an instrument and no corporate consent selected.
const evidence = await verifyEquityEvidenceChoices(
  { selection, choices: [{ instrument, consent: null }] },
  [builtTransaction.id],
  signal,
);
await submitEquityProposal(
  { kind: "native", selection, submissionId, bytes, evidence },
  signal,
);
```

For a batch, pass one `{ instrument, consent }` pair for each server transaction
ID, including `{ instrument: null, consent: null }` for a transaction with neither
link. The verifier binds each selected pair to its server-provided ID and returns
the `evidence` array required by [T77](equity-submission.md). Multiple transaction
IDs use their input order. Within each transaction, an instrument precedes a
consent when both are present.

The page number is a lookup hint. A successful verification requires both UUIDs
to match one currently authorized version. A selection that is missing,
ineligible, or has moved out of its page must be selected again. Catalog failures
surface as errors, and a failed link prevents the whole evidence array from being
returned. The worker and database remain responsible for their final exact
version and authority checks when staging and posting.

These helpers use the existing Supabase session and Data API configuration, React
and Zod. No configuration, dependency or license changes are required. Native
route integration and testing the full proposal-to-review workflow are owned by
T33.
