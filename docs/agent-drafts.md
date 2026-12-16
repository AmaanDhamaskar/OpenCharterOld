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

An absent or disabled model uses the offline terms. When enabled, the caller
supplies a guarded interpreter that receives only the bounded question and
separate fixed instructions. Its proposal must agree field for field with
the offline terms, including unresolved fields. Extra fields, changed terms,
unsupported responses and adapter failures yield an unsupported result.
Keep live grant rechecks, provider configuration, budget enforcement, and
confirmation dispatch in the later integration.

These internal skills use Node.js 24, the existing Core workspace package
(AGPL-3.0-or-later) and Zod 4.6.7 (MIT). They add no environment settings,
dependencies or licences. Tests use fictional facts, the existing offline
interpreter and mocked model responses.
