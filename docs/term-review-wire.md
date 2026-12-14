# Vault term review wire contract

T14 and T63 use the four schemas exported from `@opencharter/core` for `review` and `decide`.
T07 and T28 carry them over `POST /vault` as the operation `payload` and the HTTP 200 JSON body.
Both directions retain the 12 MiB UTF-8 transport limit and `Cache-Control: no-store` applies to
responses. The schemas accept only the fields shown below. UUID requests are normalized to
lowercase and response UUIDs must already be lowercase. [Vault transport](decisions/0009-vault-transport.md)

## Review

`reviewRequestSchema` accepts `{ documentId, versionId, page }`. Always choose an exact version and
a one-based page in 1–256. An authorized historical version is a valid target.

`reviewResponseSchema` requires these fields in every state.

| Fields | Meaning |
| --- | --- |
| `companyId`, `userId`, `documentId`, `versionId` | Verified tenant, requesting user and exact resource UUIDs. |
| `page`, `isCurrent`, `hasPdf` | Echoed request page, whether the version was current on the status read, and whether an Office PDF derivative was available. |
| `status`, `pageCount`, `proposalCount`, `pageText`, `proposals`, `decisions` | Status and content as defined below. |

| `status` | `pageCount` | `proposalCount` | `pageText` | `proposals` and `decisions` |
| --- | --- | --- | --- | --- |
| `queued`, `failed`, `unavailable` | `null` | `null` | `null` | Both `[]`. `hasPdf` is `false`. |
| `empty` | 1–256 | `0` | `null` | Both `[]`. |
| `ready` | 1–256 | 0–128 | The exact unmodified text of `page`, up to 65,536 UTF-16 units. A blank page can occur in a multi-page document. | All proposals and all recorded decisions for the version, each with at most 128 entries. |

In `empty` and `ready`, `page` must be within `pageCount`. Each proposal is
`{ field, value, source: { page, start, end, quote } }` with the T04 field set and original value.
The zero-based proposal index is its position in the immutable array. Sort order is ascending
source page, start, then end. Identical locators on different fields are allowed and keep their
immutable relative order. Each source page is within `pageCount`. Source offsets are zero-based,
half-open UTF-16 indices and the quote length equals `end - start`. Proposals on the requested
page must match the exact slice. Proposals on other pages carry their quote and locator, and the
client requests that exact page to verify a citation before highlighting it. On every cited page,
quotes must agree at every overlapping UTF-16 offset. A ready version may have no proposals
across the entire document, and the requested page can have none even when other pages have
proposals. Render the strings as text. [Extraction and review](decisions/0011-term-decisions.md)

The `unavailable` state describes an authorized version without a usable extraction result.
Missing or inaccessible resources use the transport's non-2xx errors. [Vault transport](decisions/0009-vault-transport.md)

Each decision is `{ decisionId, proposalIndex, action, actorId, createdAt, reviewedValue }`.
Decisions are ordered by strictly increasing proposal index and have unique decision IDs. Each
references an existing proposal from the same response. The actor is the original human reviewer
and may differ from `userId`. `createdAt` retains UTC seconds and up to six fractional digits,
ending in `Z` or `+00:00`. `reviewedValue` equals the original `value` for `confirm`, is a nonblank
human value for `correct` and is `null` for `dismiss`. All text is well-formed Unicode. Quotes,
suggested values and reviewed values are at most 512 UTF-16 units, with money preserved as strings.

## Decide

`decideRequestSchema` accepts `{ documentId, versionId, proposalIndex, action, submissionId }`
for `confirm` or `dismiss`. For `correct` it additionally requires `correction`, a nonblank
string of up to 512 UTF-16 units. Indices are 0–127 and the worker checks the actual proposal count.
T63 generates a fresh random UUIDv4 `submissionId` on the server for every explicit human
submission and binds it to the exact request, including the correction when supplied. Treat
`submissionId` as an ephemeral correlation value. T14 derives the company, reviewer, source,
suggested value, decision ID and timestamp through the verified session, immutable evidence and
decision write. T60 checks the correction's field semantics, including exact dates and decimal
money strings. [Decision write and audit](term-decisions.md)

`decideResponseSchema` accepts `{ companyId, documentId, versionId, decisionId, proposalIndex,
action, actorId, submissionId }`. T14 echoes `submissionId` from the parsed request after
verifying its decision write receipt. The acknowledgement binds the persisted decision to the
authenticated reviewer and exact submission. Keep `submissionId` out of persistence and use the
worker-generated `decisionId` for the RPC and encrypted evidence. Omit raw errors, credentials and
sealed material from every response.

## Checks at both ends

All four schemas are Zod objects. Pass request schemas directly to the worker's
`defineVaultHandler` and pass each request and response schema pair to the web server's
`vaultJson`. The helpers call `.strict()`, which retains the action and status checks.
`hasValidDecideAction` narrows a parsed handler payload to `DecideRequest` and
`hasValidReviewState` narrows a parsed `vaultJson` result to `ReviewResponse`.

- T14 parses the request after T07 authentication, authorizes and audits exact-version reads via
  T39, and binds each RPC result to the verified tenant and resource. Verify status, counts and
  derivative identity before assembling the response. Derive page text by selecting the exact
  requested page from the authenticated T50 array. Verify the full set of source spans and each
  stored decision with T50 and T60. Validate and bind every structured response before release
  using `matchesReviewResponse(response, request, identity)` or
  `matchesDecideResponse(response, request, identity)` after schema parsing. For a successful write
  also check the SQL receipt against the worker-generated decision UUID. T13 independently checks
  the current head and write authority when recording a decision.
- T63 parses both directions and applies the same binding checks with the verified session and
  exact request. Recheck workspace visibility and privilege. Reject stale forms when the bound
  user, company or resource has changed. Recheck write authority and the current head before
  submission. The write membership lookup uses the verified bearer at the configured Supabase
  origin. A redirect returns `unavailable` before worker dispatch. Treat an acknowledgement
  mismatch or ambiguous result as a failed confirmation.
  Recover through an authorized exact-version review read without retrying the write. Match the
  recorded decision's proposal index, actor and action to the request, and for a correction
  compare its reviewed value with the submitted replacement. The review read establishes the
  recorded outcome. `isCurrent` is a read snapshot. Use it to disable historical review actions
  and rely on the write checks at submission.
- T17 requests the citation's exact version and page, waits for the T63-validated response, and
  checks for `ready` and an exact UTF-16 slice match before focusing the citation. Compare the
  proposal at that index with the selected citation if it came from an earlier response. Report
  submission success when the authorized review read finds the acknowledged decision, or finds
  the matching recorded outcome after an ambiguous response.

## Server helpers for T17

Import these functions from `apps/web/lib/vault/term-review.ts` in server components and server
actions. Build `VaultTermReviewTarget` with the authenticated page's `companyId` and `userId`, its
exact `workspaceScope`, and the authorized `documentId` and `versionId`. Capture that target in the
server action at render time. A page or action rechecks current access against the captured target.
The action accepts page or decision fields from the browser. Keep identity, scope and source IDs
in the server-bound target. Render text and corrections as text, and keep them out of URLs and logs.

| Function | Result |
| --- | --- |
| `readVaultTermReview(target, page)` | `{ ok: true, review }` with a validated `ReviewResponse` for the exact page and version. Historical versions remain readable under current authorization. |
| `readVaultTermReviewForDisplay(target, page)` | The same review with a web-only `canWrite` boolean. A current, ready review needs a fresh scoped membership check before the UI can offer decisions. An authorized read remains available if the write check fails. |
| `decideVaultTerm(target, submitted)` | `{ ok: true, decisionId }` after a bound acknowledgement. `submitted` takes `proposalIndex` and `action`, plus `correction` for `correct`. Only the current head with write authority is eligible. |
| `recoverVaultTermDecision(target, submitted)` | `{ ok: true, decision }` with the matching stored `ReviewDecision` or `null` when the read does not establish that outcome. It uses page 1 of the exact version because every review page carries the complete decision list. |

Each helper also accepts an optional final `AbortSignal` and returns `{ ok: false, code }` on
failure. The shared codes are `invalid_request`, `unauthenticated`, `forbidden`, `not_found`, and
`unavailable`. A hidden or privileged source returns `not_found`. A decision can also return
`conflict` for a stale head or a worker conflict, and `ambiguous` when the worker outcome cannot
be verified. A correction is preserved exactly and the worker checks its field-specific format.
[Correction formats](term-decisions.md#correction-formats-for-t17)

Invoke the write helper only for an explicit, authenticated human confirm, correct or dismiss
submission. Protect the action with same-origin POST checks. Require the configured public origin
and an expected host, and reject a present `Sec-Fetch-Site` value other than `same-origin`, following
T48's public-origin check. Preserve the captured target across submission and keep the response and
review page uncached. Use an authorized review read to refresh the original version after a conflict
or denial and keep the submission error visible. Reserve lost-response recovery for `ambiguous`
outcomes. `recoverVaultTermDecision` can check the original submission's index, actor, action and
exact correction against the stored outcome. Never resend a decision automatically, including on
timeout or cancellation.
[Public-origin checks](vault-upload.md)

The helpers use the existing vault configuration and Node.js 24 runtime. They add no environment
variables or dependencies. The web app uses its existing `server-only` 0.0.1 (MIT), local
`@opencharter/core` 0.0.0 (AGPL-3.0-or-later), Zod 4.6.7 (MIT), `@supabase/ssr` 0.12.7 (MIT)
and `@supabase/supabase-js` 2.120.0 (MIT). The server uses Node's `randomUUID` for submission IDs.

## Exact version review

Open the selected version in its authorized workspace. The bare T55 version path opens page 1.
`vaultReviewPath(scope, { documentId, versionId }, page, decisionId?)` in
`apps/web/lib/vault/paths.ts` builds the same route with `?page=2` for a page selection, and
optionally `&decision=<decision UUID>` for the verified source of a recorded decision. `page`
is a canonical one-based integer from 1 through 256 and the worker verifies that the requested
page exists. A decision selector requires its exact source page and is resolved from the
authorized review's recorded decisions. The version renderer verifies the selected proposal's
exact UTF-16 span against that page before focusing the highlight. An unavailable source shows
a fixed message. Use `prefetch={false}` so that opening the link initiates the read. The URL carries
only the scoped resource IDs, the page number and the optional decision ID.

The signed original stays available through the exact-version download control. The review
reads one extracted text page at a time and displays processing status and the immutable
proposals and recorded decisions. Page search runs locally. An explicit page or source button
loads its page through an uncached Server Action. Queued processing checks the selected version
and page at most six times at 2.5-second intervals while the view stays open. If the sixth check
still reports queued, the live status prompts for manual refresh once that read has settled. The
refresh button requests the selected page on demand. Privileged versions have no extracted review
or polling.

Accept and Dismiss open a confirmation that states the effect and focuses Cancel. Cancel returns
focus to the original button. The correction editor explains the effect of saving the replacement
and each confirmed action submits one decision. Controls require a current version and write
authority, and the write rechecks both. Each action checks the configured public origin, host and
fetch site and uses the render-bound user, company, scope and version. Correction input stays in
the POST body.

The live status announces a recorded decision. Normally, focus moves to that decision, to the
correction input on a validation failure, or to the submission error after a conflict or denial.
If the reviewer moves focus during the write or the follow-up read, a control that stays usable
keeps focus. The review shows any provenance the user can still access. An access denial removes
the decision controls until a review read verifies current write authority.
When a page read removes or disables the focused control, focus moves to the read error or review
heading. A verified citation focuses and scrolls to the highlight when focus stays where it was
at activation. If the user moves focus while the read is pending, the exact highlight appears in
place. On reload, the page shows the original suggestion, reviewed value where applicable,
reviewer, UTC time and source.

The page uses the existing Next.js 16.4.6, React 19.3.1 and Zod 4.6.7 (MIT),
`@opencharter/core` and `@opencharter/ui` 0.0.0 (AGPL-3.0-or-later), and the configured
`APP_URL`. There are no new settings, dependencies or licence changes.
[Disposable browser checks](vault-browser-testing.md#company-scoped-extraction)

## Dependency and runtime check

The worker links local `@opencharter/core` 0.0.0 (AGPL-3.0-or-later) through `workspace:*`.
The shared schemas use the already pinned Zod 4.6.7 (MIT). There are no new settings or external
dependencies. After a frozen install, run this from the repository root under Node 24.

```sh
cd apps/worker
node --input-type=module <<'JS'
import assert from "node:assert/strict"
import { reviewResponseSchema } from "@opencharter/core"
import { extractTermProposals } from "./src/documents/proposals.ts"

const pageText = "Purchase Amount: USD 9,007,199,254,740,993.0500"
const proposals = extractTermProposals([{ page: 1, text: pageText }])
const id = "00000000-0000-4000-8000-000000000001"
const response = reviewResponseSchema.strict().parse({
  companyId: id, userId: id, documentId: id, versionId: id, page: 1,
  status: "ready", isCurrent: true, hasPdf: false, pageCount: 1,
  proposalCount: proposals.length, pageText, proposals, decisions: [],
})
assert.equal(response.proposals[0].value, "USD 9007199254740993.0500")
JS
```

## Worker registration and failures

The worker enables `review` and `decide` when the vault authorizer, service RPC client and
company key wrapper are configured. Both operations use the existing Node.js 24 runtime,
`@opencharter/core` and `@opencharter/signing` 0.0.0 (AGPL-3.0-or-later) and Zod 4.6.7 (MIT).
The existing vault settings are sufficient.

Pending, failed, unavailable and scanned results use authorized status metadata alone. A ready
review verifies text, suggestions and decisions through separate audited reads for the exact
version. It returns the requested page and the bounded review list. A decision verifies the
text and suggestions before sealing the reviewed value. The write checks authority and the
current head within its transaction.

The worker returns HTTP 404 for a page or proposal outside the authorized version and for a
stale decision target. Invalid inputs and corrections return 400. A duplicate decision
returns 409. A failed evidence check or unverified acknowledgement returns 503. Recover an
ambiguous write by reviewing the exact version.
