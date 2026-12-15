# Review an Equity posting request

Open `/equity/review` as a current administrator of the selected company. The
pending queue is bound to the current ledger revision and administrator grant.
Open a request to inspect its proposed OCF objects and IDs, prior revision,
proposer, evidence, findings and before-and-after ledger effects. Expand an
object to inspect all its exact fields. Evidence references identify the
authorized document and version. An administrator's posting decision and the
corporate consent for a transaction are separate records.

The transaction list, object summaries, evidence rows, position changes and
ledger findings show the same exact identifiers. Printable ASCII characters
keep their spelling except for backslashes, which appear doubled. Spaces,
control characters and characters outside printable ASCII appear as
four-digit UTF-16 escapes. For example, `tx a` appears as `tx\u0020a`,
whereas a literal `tx\u0020a` appears as `tx\\u0020a`. Expand an object
with Enter or Space to read its original OCF JSON.

Choose approval or rejection and confirm the displayed request. A fresh,
verified approval can dispatch the exact posting to the private Equity worker.
Rejection closes the request. A change of access, proposal or prior revision
can require a new review. Loading the page, browsing the queue and opening a
proposal are read-only.

If a confirmation response is lost or a result is unconfirmed, use **Check
recorded outcome** in the open review. This checks the exact authoritative
decision and, for an approval, the posting receipt. A recorded approval and
an unconfirmed posting remain distinct. Keep the review open while checking
an uncertain result. The status action performs only reads.

Server actions bind the verified reviewer identity and proposal summary in
Next.js encrypted closures. Browser values can select a request in the
verified queue or convey the administrator's choice. The posting review,
decision and historical recovery clients independently recheck current
authority and exact request identity. The route adds no configuration,
dependencies, package API or database changes. It uses the existing
Next.js 16.4.6, React 19.3.1 and Zod 4.6.7 (MIT), and Playwright 1.65.1
(Apache-2.0) for disposable browser checks.

- [Preview contract](posting-review-preview.md)
- [Decision client](equity-decision-client.md)
- [Posting status reader](equity-posting-status.md)
- [Disposable Equity browser checks](equity-browser.md)
