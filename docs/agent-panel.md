# Assistant panel

The standalone `AssistantPanel` in `apps/web/components/agent` accepts a
catalog of authorized workspace and request choices. It starts with no
selection. The user selects the workspace and request, then supplies a
question for document, financing and obligation reads. T39 allows up to
512 Unicode code points for document and obligation questions and 600 for
financing. The panel preserves what the user enters and explains invalid
input beside the field. Capitalization choices pin the typed question,
cutoff and ledger revision. The Compliance obligations choice carries
its deliberate list or exact-record selection.

## Integration

Provide a fresh, opaque `contextKey` when the authenticated identity,
session, company, grant, route context or authorized request catalog
changes. Set it to `null` while authorization is absent or unknown. Keep
the key stable for ordinary renders. Keep secrets out of the key and
catalog. Remounting the interaction clears question, progress, result and
confirmation state and aborts the old request. Changing the workspace,
request or question in the panel also clears the data and aborts the active
request. The shell manages visibility, navigation and focus restoration
when the panel closes.

Populate each workspace's `requests` with current authorized options.
Use unique, nonempty option IDs scoped to that workspace. Each option
carries a plain label and a T39 command or question template. An obligations
choice also carries `complianceSelection`. Include both the obligation and
evidence labels on a closure choice. The confirmation also shows the
obligation ID and revision, evidence document ID and evidence version ID
from the captured submission. These references distinguish records with
identical labels.

The injected `transport(submission, signal)` submits
`{ workspace, command, complianceSelection? }` to the authenticated web
broker and returns the response body for that call. Pass the signal through
to the fetch. The broker is responsible for authorization, provenance,
correlation and the [T79 projection](assistant-browser-stream.md).
T43's transport distinguishes T41's pre-stream JSON denials using the
broker's documented HTTP status and fixed error code. For a recognized
denial, consume the broker response and return a body with one
`encodeAssistantBrowserFrame` frame using a fresh public stream ID,
sequence zero and `{ type: "final", result: { kind: "failure", code: "denied" } }`.
Close that body after the frame. The panel announces access denial and
suppresses retry. Only pass the projected T79 stream through to the panel.
Reject transport failures and unrecognized HTTP responses. The panel
has no deployment settings and does not persist submissions or results.

Each request uses its own cancellation signal and a one-minute client
deadline covering transport and body reads. T79 enforces its frame and
byte limits and withholds the final event until clean EOF. Cancel discards
any buffered final. A transport that resolves after its request has been
superseded has its body cancelled. Status messages announce verified
progress and fixed interruption and failure text. Retry is explicit and
available for interrupted reads or drafts. A closure proposal requires
separate confirmation on every submission. Check the approvals inbox for
an existing proposal after an interrupted closure submission.

The [T86 result views](assistant-results.md) render plain text and typed
citations. Supply `onOpenCitation` to resolve the exact locator through
authorized workspace navigation. Supply `onConfirmSimulatorHandoff` to
hand confirmed draft inputs to the editable simulator. The assistant panel
can create a pending proposal through the broker. The approvals inbox owns
approval and execution stays behind the authorized action path.

## Verification

The existing `pnpm test:e2e` command includes the UI Playwright fixture.
The fixture uses fictional records, an injected byte stream and no models
or external services. No dependencies or licences were added. This code
uses the existing React, OpenCharter UI and browser stream APIs.
OpenCharter code is licensed under AGPL-3.0-or-later.
