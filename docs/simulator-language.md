# Simulator questions

Open `/equity/simulator/question` with an administrator or member session that
can simulate in the current Equity workspace. The question form uses a fictional
opening of 10 million fully diluted shares, including 1 million available option
shares. Enter a priced round in USD, inspect the proposed inputs, edit any terms,
and confirm the exact inputs before running. Changing a term clears confirmation.
Cancelling returns to the question.

## Supported language

- “Raise $5m at $15m pre-money” supplies a round size, valuation and basis.
  Post-money and pre-money can be spelled with a space instead of a hyphen.
  USD amounts accept dollar signs, grouped thousands, and `k`, `thousand`,
  `m` or `million`. A bare amount also means USD.
- “Add 500,000 pool shares pre-money” sets a fixed increase. “Top up the option
  pool to at least 12% post-money” sets a minimum available percentage of
  fully diluted shares at close. “Set the option pool to 12% post-money” is
  shorthand for that minimum. The simulator adds zero shares if the existing
  reserve already meets the minimum at close. The closing percentage can
  exceed the minimum. Supply the timing when changing the pool. The default
  adds zero shares.
- “Allocate $4m to the lead investor” sets one lead check within the round.
  Remaining whole shares go to a fictional other-investors group. The default
  lead check is zero. New shares use one fictional preferred class.

Join supported clauses with a comma or `and`. A question can begin with
“What happens if we”. Omitted or repeated terms that require a choice leave
editable blanks. The interpreter rejects instructions outside the grammar,
including exact pool percentages, pool reductions, maximum pool percentages,
ranges, non-USD currencies, named buyers, SAFEs, notes, pro rata, exits, and
requests to post, approve or bypass confirmation. Use the simulator controls
for a richer scenario. The engine can reject a minimum if whole-share
allocations do not reconcile with the requested pool.

## Interpretation and confirmation

Offline interpretation is the default. When the web server has the private
worker transport configured, the question form offers an unchecked option to
use the agent. The server checks the entire question against the supported
grammar before registering the agent run. Only the bounded question text can
reach the configured provider, with fixed instructions sent separately. The
worker uses the strict financing proposal schema and the metered T22 drafting
route.

The private T41 transport validates the worker response through the end of the
stream. T115 checks that each proposed field agrees with the offline
interpreter, including blanks and percentage precision. If the worker rejects
the request, its budget is exhausted or it is unavailable, clear the agent
option to submit the question offline. The worker uses its offline interpreter
when `LLM_ENABLED` is unset or `0`.

The server binds the proposal to the verified session, exact Equity grant and
ledger revision from the original opening. After a worker response, it
rechecks that binding before displaying editable inputs. If the sign-in token
changes, return to the question and request a fresh proposal.
[Session continuity decision](decisions/0024-simulator-session-continuity.md)

The server uses the submitted, explicitly confirmed terms, validates the T40
input envelope and checks the original binding again. T130 displays results from the
deterministic engine. Agent runs use the existing private run history and usage
records. The question flow creates no saved simulation, approval or ledger
entry.

## Configuration and tests

The option appears when the server validates the origin and shared secret for
the [private worker transport](agent-web.md). Set
`LLM_ENABLED=1` on the worker and complete the [model
settings](agent-model-settings.md) to enable model-backed agent
interpretation. Use a complete `_DRAFTING` override to select a separate
drafting route. Provider credentials stay on the worker.

The disposable Playwright suite runs the private worker with models disabled
and covers cancellation, edits, explicit confirmation, exact results and grant
revocation. Unit tests exercise validated worker responses and denials in the
web integration. The worker's [drafting tests](agent-drafts.md) use mocked
providers. This feature adds no packages or licence obligations. The existing
Next.js, React and Zod dependencies use the MIT licence, and application code
uses AGPL-3.0-or-later.
