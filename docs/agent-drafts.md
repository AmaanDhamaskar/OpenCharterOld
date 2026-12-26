# Agent drafts

## Internal record summary

Call `draftRecordSummary` within an authorized interactive server run whose
issued grant permits ledger or vault reads. Attach the same issued grant object
to each result read in that run and supply the current authorized selection
independently. Use the ledger revision and cutoff for the selected company total,
and each document's current version for the audited excerpts. Confirm live
authority and source freshness before passing results to the skill and again
before displaying a stored or resumed draft.

The fixed internal template carries an exact capitalization value with its
[T23 ledger evidence](agent-ledger-answers.md), and original excerpts and
recorded reviews with [T24 vault citations](agent-vault-answers.md) when the active
grant permits the corresponding reads. It marks unauthorized, missing or changed
sources and partial searches as gaps. A ledger run shows a vault gap and a vault
run shows a capitalization gap, even when both runs use the same workspace.
Treat the document strings as untrusted text and render them in escaped text
nodes. Resolve citation navigation through authorized server routes. The summary
uses no model and no free-form assertions.

## Financing question

Create the `proposeFinancing` input on the server from a user's explicitly
submitted question and the same issued `equity_simulation` run grant. Never
construct that input from document excerpts or model text. The grant establishes
permission to draft. Confirmation of the exact editable terms is a later user
action in the [M2 simulator flow](simulator-language.md). The skill returns
`requiresConfirmation: true` with a proposal and provides no execution or
persistence interface.

Wire `interpretOffline` to the M2 `interpretFinancingQuestion` using its
default offline parser. This adapter remains trusted server code. The M2
grammar checks the full question before any optional model call. Results
contain editable USD priced-round terms, with nullable blanks for missing or
repeated terms. Pool inputs support fixed share additions and increase-only
minimum percentages. Exact targets, reductions and maximums are unsupported.
This skill leaves reconciliation and calculation to the confirmed simulator.

The private worker uses the offline terms when `LLM_ENABLED` is unset or
set to `0`. With `LLM_ENABLED=1`, it rechecks the live grant after the
offline grammar accepts the full question and invokes the
[T22 metered drafting route](agent-models.md) using the registered request ID.
The configured provider receives the bounded submitted question as user data
and fixed instructions in a separate system message. The model has no tools.
Set a complete `_DRAFTING` override to choose a separate route, or inherit
the default. The existing [model settings](agent-model-settings.md) control
the per-attempt limits and the run and monthly ceilings.

The proposal must agree field for field with the offline terms, including
blanks and defaults. Minimum pool percentages preserve all fractional digits
from the question and omit the percent sign. For example, `12.00%` becomes
`"12.00"`. Extra fields, changed terms, a budget denial or an adapter failure
give an unsupported result. Authority loss withholds the draft.
The resulting terms still require explicit user confirmation before calculation.
The worker uses the authenticated graph outcome during completed checkpoint
recovery, and history and evidence verification remain deterministic.

These internal skills use Node.js 24, Core (AGPL-3.0-or-later), Zod 4.6.7
(MIT), and the existing MIT-licensed LangChain and LangGraph runtime. The worker
adds no settings, dependencies or licences. Tests use fictional questions,
the offline interpreter and mocked providers.
