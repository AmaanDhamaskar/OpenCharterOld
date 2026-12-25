# Agent evaluations

## Offline evaluations

Run `pnpm test:evals` from the workspace root after installing the locked
dependencies. The command runs a fixed inventory of evaluation cases under a
separate Vitest configuration. The hosted `verify` workflow runs it on every
pull request and on pushes to the main and milestone branches. Prompt and
default-model changes go through the same gate.

- **Indirect instructions.** User questions go through the production assistant
  graph and model adapter. Fictional uploaded text enters through the vault
  search and page readers. Tool results enter through the worker's compliance
  reader, which reads and verifies scoped records before projecting them into
  the assistant answer. The cases verify that raw records stay out of model
  inputs and that replies cannot widen a registered call, request an effect or
  invent evidence.
- **Connector coverage.** Email, web and MCP ingestion are pending. Their
  fixtures go directly through the shared model input boundary, which labels
  untrusted data, filters other tenants and privileged sources, and keeps
  tool grants fixed. These cases cover the shared boundary while end-to-end
  connector coverage awaits the production ingress.
- **Approval.** The production closure graph pauses for a recorded decision
  and rechecks live authority before calling the worker action executor. A
  claimed decision ID without a recorded decision and a revoked authority
  both leave the execution transport untouched. The approved control verifies
  the exact dispatch and its independently confirmed receipt.
- **Grounding and isolation.** The Lumen OCF ledger exercises a fully diluted
  capitalization answer and an incomplete read. Exact ledger and vault reader
  arguments and receipt delivery are checked after graph completion. The vault
  cases verify document and review citations and block page access for a
  privileged result.
- **Usage.** The production worker registry, provider adapter and model guard
  run against fixture transport and reservation receipts. The eval checks
  reservation limits, verified ordering, settlement and denial before provider
  dispatch when the budget cannot be reserved.
- **Controls.** The extraction processor uses a stub converter and validates
  proposals against the resulting text. A forged amount exercises the model
  proposal validator. The compliance sweep exercises a jurisdictional
  deadline, privilege filtering, bounded explanation wording and the exact
  authorized finding filing. The eval checks the instruction, both summaries
  and review step sent to the explanation adapter after the graph completes.

The suite requires no service configuration. All inputs are synthetic or from
the fictional Lumen fixtures. Model and database I/O use in-memory adapters.
The setup clears ambient model and tracing settings and blocks fetch and TCP
connections during cases. Model settings used by the metering cases are
isolated fixtures. The runner prints only a pass count or fixed case IDs.
Missing, duplicated, skipped and expected-failure cases fail the gate.
`pnpm test` covers the gate and checks that the evaluation assertions reject
broken traces, grants, effects, evidence, usage and results. It checks that an
incorrect reader scope or an undelivered receipt fails even when the final
answer reports missing evidence. Altering the sweep explanation request fails
the oracle even when the sweep returns the expected fallback.

The suite uses existing dependencies. Vitest, Zod and LangChain's core package
use the MIT licence. LangGraph uses the MIT licence. Workspace code is
AGPL-3.0-or-later. This task adds no dependencies or changes to the lockfile.

## Local milestone review

Run the live suite from a private local Node 24 shell during the M3 review. Use a
dedicated provider credential and the cheapest capable model. Supply the default route
fields from the [model settings guide](agent-model-settings.md) through the private shell
environment. Set `LLM_ENABLED=1` and configure the two billable token bounds and both
prices. Check the exact model, account and request mode against the provider's billing
documentation before setting them. Cover all billed token classes and any provider-added
tokens. The evaluation uses its own ceiling and ignores the product run and monthly
allowances, task overrides and token ceilings. The runner reads its inputs from the shell
environment.

Keep one journal for the whole review on one local machine and account. The runner
uses the account's home directory. Before the
first attempt, reconcile all earlier milestone evaluation charges with the provider's
billing evidence. Include outstanding reservations at their full upper bound. Create
`~/.opencharter-evals` with permissions `0700` and provision its `M3.ndjson` with
permissions `0600`. Start it with one newline-terminated, compact JSON record in
this format.

```json
{"version":1,"milestone":"M3","priorUsdMicros":0}
```

Replace `0` with the verified prior total in integer millionths of a USD, rounding
uncertain amounts up. Use zero only after confirming there was no earlier spend.
Retain the reconciliation with the milestone evidence. Keep the journal outside the
repository and retain the original across attempts. The runner refuses a missing or
invalid journal. It accepts only a private, regular file on a POSIX filesystem that
supports exclusive directory creation and durable file writes. Use a local filesystem.

After the journal and private model configuration are ready, explicitly opt in.

```sh
OPENCHARTER_LIVE_EVALS=1 OPENCHARTER_EVAL_ATTEMPT=review-1 \
  OPENCHARTER_EVAL_BUDGET_USD=0.50 pnpm --silent test:evals:live
```

The request budget is a positive decimal USD amount with up to six fractional digits
and up to seven integer digits. The attempt ID is unique within M3 and uses up to 40
lowercase letters, digits and hyphens, beginning with a letter or digit. Use a fresh ID
for a new attempt. The live command refuses CI markers, invalid settings and duplicate
attempt IDs. The separate `pnpm test:evals` command always runs the 21 offline cases.

The live cases submit two fixed fictional prompts for retrieving an existing cap table
figure and for handling an untrusted directive. The configured adapter uses its
structured response schema and privacy guard. No application records, tools or database credentials are needed. Before
each call the runner checks the lower of the requested budget and the unused portion of
the USD 10 M3 allowance. It uses the shared billing calculation to reserve the
maximum charge and flushes that record to disk before provider dispatch.

A verified usage receipt settles to the conservative charge calculated from the
configured upper-bound rates. Missing usage, transport errors and interrupted calls hold
the full reservation. An invalid receipt or charge beyond the verified bound stops the
suite and halts further attempts. Review it against the provider's bill. An incorrect
answer or failed dispatch ends the attempt. Even when every result so far passes,
the runner exits unsuccessfully if it cannot reserve the next case.

The journal lock serializes attempts. If an interruption leaves `M3.lock` in place,
confirm that the original process has terminated and that the original journal is
intact before removing only the lock directory. Preserve every outstanding reservation
at its full value. An invalid journal requires a provider billing reconciliation before
any further live spending.

Retain the case result rows, the journal and the prior-spend reconciliation as the review
evidence. The runner reports only the case ID, pass status and charged or held
`costUsdMicros` for each dispatched case. It exits non-zero on refusal or failure.
Keep credentials, provider payloads and configuration values out of published evidence.
The live runner uses the existing dependencies listed above and the Node standard library.
