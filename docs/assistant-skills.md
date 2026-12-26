# Deterministic interactive assistant skills

The internal `prepareAssistantSkill` entry point takes the private T39 request
bytes, the independently accepted command and binding from authenticated
registration, and the issued grant from the T05 input boundary. Supply the
server-selected Compliance list or exact obligation when registering that read.
The adapter compares the decoded request with the accepted inputs, validates
the grant through the Core tool boundary and freezes the plan. The ledger
revision, inclusive cutoff, typed subject, vault query and output remain bound
to the accepted command. The Compliance question remains in the private request
for correlation. Closure follows its separate proposal path.
[Private protocol](agent-wire.md) · [Input boundary](agent-inputs.md)

Provision T36 callbacks with `bindAssistantSkillReaders` using the plan and
grant. Its trusted factory receives the plan's binding, grant, ledger revision
and Compliance selection. Use those values to provision fresh run-bound T36
readers, with the original Auth session and current bearer supplied by the
server. Pass the resulting reader bundle and the same grant to
`runAssistantSkill`. The dispatcher rejects a bundle issued for another plan
before invoking it. The optional proposed read call must equal the derived tool
and input. The obligations tool takes an empty input and the dispatcher checks
returned facts against the accepted Compliance selection.

Supply a `checkAccess` callback that verifies current authority and the
registered binding for the original actor and run. The callback runs before
dispatch and again before returning a result. The skill passes a signal bounded
by 25 seconds and the caller's cancellation signal. It releases a fixed
failure on cancellation, timeout or denied authority. Apply the same live checks
when using a stored result in a later step.
[Worker readers](agent-readers.md)

Ledger and vault record summaries use T25 with evidence from the single active
grant. T24 verifies the current audited pages and T39 projects the exact displayed
spans and review decisions. Partial vault answers and summaries carry verified
excerpts that fit within the T39 frame. Both outputs return `incomplete/partial_record` and retain the
coverage gap for history when a verified partial search finds zero excerpts
or the frame cannot carry them. A changed ledger revision or a complete vault
search without excerpts yields `incomplete/missing_evidence` and retains any
T25 summary gaps for history. Partial obligation coverage also yields an
incomplete status. Render copied titles, labels and quotes as escaped text.
The financing draft uses T25 with the trusted offline M2 interpreter supplied
by the caller. It returns editable terms with
mandatory user confirmation before calculation. [Agent drafts](agent-drafts.md)

The returned final event is checked with the T39 encoder. Answers, drafts and
incomplete results also carry the validated request, tool input, final result
and any summary gap markers for T28's encrypted history. A failed attempt also carries the tool name, fixed
failure code and whether the tool returned the failure, threw, was interrupted
or was followed by a failed live access check. This metadata appears only after
a trusted adapter starts. It carries no call arguments, evidence or exception
details. An adapter exception can accompany an incomplete result with T25
gaps. Keep this metadata on the server and use the existing journal with its
live authority checks. T28 owns graph execution, model choices and streaming.

There are no new settings, dependencies or licences. The skills use Node.js 24
and existing OpenCharter packages under AGPL-3.0-or-later. Existing schema
validation uses Zod 4.6.7 under MIT. Tests use fictional evidence and injected
readers.
