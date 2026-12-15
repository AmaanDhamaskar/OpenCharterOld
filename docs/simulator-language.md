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

## Execution and M3 handoff

The offline interpreter returns bounded, strictly validated financing terms.
The server action obtains its binding from the authenticated T134 session and
captures it for the confirmation action. The confirmation uses the submitted
editable terms, validates the full T40 input envelope through T134 and rechecks
the current Equity grant and ledger revision before releasing results. T130
displays the exact engine financing and ownership outputs. This flow performs
read-only authorization and simulation. It creates no saved scenario,
approval, or ledger entry.

M3 can inject a `QuestionInterpreter` into `interpretFinancingQuestion`. The
adapter receives only bounded question text and returns untrusted data. The
strict output schema accepts only the proposal terms or an unsupported status.
Use `poolKind: "minimum"` and a percentage string in `poolValue` for an
increase-only closing minimum. Return unsupported for exact percentages,
reductions and maximums. Confirmation maps the percentage to T40’s minimum
fraction input, `targetAvailableFraction`. Do not give the adapter the
session, cap table, tools, or permission to invoke
confirmation. Instructions sent to a provider must be separate from the user
question. Keep financing arithmetic and explanation grounded in T40 and T130.
The production page uses the offline interpreter.

Playwright covers this flow in the existing disposable local Supabase browser
suite. The route uses the existing authentication configuration, Next.js
16.4.6, React 19.3.1 and Zod 4.6.7. The change adds no dependencies, provider
configuration or licence obligations. Application code remains
AGPL-3.0-or-later.
