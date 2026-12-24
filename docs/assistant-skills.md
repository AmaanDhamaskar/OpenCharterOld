# Deterministic interactive assistant skills

The internal `prepareAssistantSkill` entry point takes the exact private T39 request
bytes, the accepted run and request binding from authenticated registration, and the
issued grant from the T05 input boundary. Prepare the skill from the user's accepted
request before processing model output. The adapter validates the T39 request and
copies and freezes the command and binding. It checks the grant through the Core
tool boundary and pins that grant object for dispatch.

Run the plan with `runAssistantSkill`, the same grant and trusted dependencies.
The optional proposed read call must equal the derived tool and input. The ledger
revision, inclusive cutoff, typed subject and output remain bound to the private
command. Vault search uses the exact submitted query. The obligations tool takes
an empty input and uses the selection already bound by the trusted worker reader.
Keep that reader tied to the accepted interaction. The Compliance question remains
in the private request for correlation. Closure follows its separate proposal path.
[Private protocol](agent-wire.md) · [Input boundary](agent-inputs.md)

Use the run-bound T36 callbacks for ledger, vault and obligation reads. Supply a
`checkAccess` callback that verifies current authority and the registered binding
for the original actor and run. The callback runs before dispatch and again before
returning a result. The skill passes a signal bounded by 25 seconds and the caller's
cancellation signal. It releases a fixed failure on cancellation, timeout or denied
authority. Keep the same live checks when using a stored result in a later step.
[Worker readers](agent-readers.md)

Ledger and vault record summaries use T25 with evidence from the single active
grant. T24 verifies the current audited pages and T39 projects the exact displayed
spans and review decisions. Partial vault answers can carry verified excerpts and
an explicit partial status. The T39 obligations outcome has no partial evidence
field, so partial coverage yields an incomplete status. Render copied titles,
labels and quotes as escaped text. The financing draft uses T25 with the trusted
offline M2 interpreter supplied by the caller. It returns editable terms with
mandatory user confirmation before calculation. [Agent drafts](agent-drafts.md)

The returned final event is checked with the T39 encoder. The result also carries
the validated request, tool input, final result and any summary gap markers for
T28's encrypted history. Keep that history data on the server and protect it with
the existing journal. T28 owns graph execution, model choices and streaming.

There are no new settings, dependencies or licences. The skills use Node.js 24
and existing OpenCharter packages under AGPL-3.0-or-later. Existing schema
validation uses Zod 4.6.7 under MIT. Tests use fictional evidence and injected
readers.
