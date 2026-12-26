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

Run the live suite from a private local Node 24 shell on Linux with readable
`/proc/self/environ` during the M3 review. Use a dedicated provider credential
and the cheapest capable model. Supply the default route fields from the
[model settings guide](agent-model-settings.md) through the private shell
environment. Set `LLM_ENABLED=1` and configure the two billable token bounds
and both prices. The evaluation uses its own ceiling and ignores the product
run and monthly allowances, task overrides and token ceilings.

Independently verify the deployment's exact provider, model, endpoint and credential
account against its official billing terms. Verify both fixed synthetic requests using
the provider's documented token counting or a documented upper bound for the full
request. Review the adapter's request builder, schema conversion and transport mode.
Account for message wrappers, schema tokens, any provider-added inputs, every billed
output token and the provider's enforcement of the requested output limit. Verify the
maximum prices for all applicable token classes, including any surcharge expressible
in those rates. A route whose contract cannot be bounded by these counts and prices
cannot run the live suite. A character estimate or a copy of the configured ceilings
cannot serve as the independent evidence.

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

Provision a second private file, `~/.opencharter-evals/M3-billing.json`, with
permissions `0600`. It records the verified route and both case-specific bounds. From
the workspace root, use this offline command to prepare the identity fields in a
private draft file. It uses the selected route and prepares the fixed cases without
calling the provider.

```sh
node --input-type=module <<'JS'
import { writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { join } from "node:path";
import process from "node:process";
import {
  describeLiveBilling,
  readLiveEvalSettings,
} from "./packages/agent/evals/live/billing.ts";
import { prepareLiveCases } from "./packages/agent/evals/live/cases.ts";

const settings = readLiveEvalSettings(process.env);
if (!settings.enabled) process.exit(1);
const identity = await describeLiveBilling(settings, prepareLiveCases(settings));
const draft = {
  version: 1,
  route: identity.route,
  pricingEvidence: "",
  cases: identity.cases.map((item) => ({
    ...item,
    inputTokens: 0,
    outputTokens: 0,
    tokenEvidence: "",
  })),
};
await writeFile(
  join(userInfo().homedir, ".opencharter-evals", "M3-billing.draft.json"),
  JSON.stringify(draft, null, 2) + "\n",
  { mode: 0o600, flag: "wx" },
);
JS
```

Compare the route and its prices to the independent billing evidence. The prices use
integer millionths of a US dollar per million tokens. Fill `pricingEvidence` with
a reference to your retained rate evidence. For each case, fill in the independently
verified worst-case `inputTokens` and `outputTokens` and a `tokenEvidence` reference to
the supporting count or provider contract. Keep the listed case order and IDs. Put
the completed file at `M3-billing.json`. Use plain decimal integers for the version,
rates and token counts. The runner refuses duplicate fields, including escaped
spellings of the same name, as well as fractional or exponent notation. Before
dispatch, the runner matches both case digests, checks that the input ceiling
covers each verified input bound and requires each verified output bound to equal
the requested generation limit. The SHA-256 digests bind the cases, output limit,
billing route, credential and adapter source to that verification. Keep the evidence and digests local. Refresh
the evidence when the billing contract, configuration, provider credential or runner
request changes.

After the journal and verified billing evidence are ready, explicitly opt in.

```sh
OPENCHARTER_LIVE_EVALS=1 OPENCHARTER_EVAL_ATTEMPT=review-1 \
  OPENCHARTER_EVAL_BUDGET_USD=0.50 pnpm --silent test:evals:live
```

The request budget is a positive decimal USD amount with up to six fractional digits
and up to seven integer digits. The attempt ID is unique within M3 and uses up to 40
lowercase letters, digits and hyphens, beginning with a letter or digit. Use a fresh ID
for a new attempt. The live command refuses CI markers, invalid settings and duplicate
attempt IDs. Unset `NODE_DEBUG` and `NODE_DEBUG_NATIVE` before starting the command.
Node's HTTP diagnostics can log authentication headers. The runner refuses nonempty
debug settings and checks for active network debug categories before reading billing
evidence or dispatching. The separate `pnpm test:evals` command always runs the 21
offline cases.

Use the standard Node 24 executable with `NODE_OPTIONS` and `SSLKEYLOGFILE`
unset, and start it without preloads or custom loaders. Supply settings through
the shell environment. The runner refuses nonempty values for either variable,
the [Node TLS keylog flag](https://nodejs.org/docs/latest-v24.x/api/cli.html#--tls-keylogfile),
and Node flags that read environment or configuration files, including the legacy
configuration aliases. TLS key logging can write session secrets even with HTTP
diagnostics disabled. The runner verifies the original process environment
through procfs before it reads credentials. An unreadable or unavailable original
environment blocks the attempt before it can reserve budget.

The live cases submit two fixed fictional prompts for retrieving an existing cap table
figure and for handling an untrusted directive. The configured adapter uses its
structured response schema and privacy guard. No application records, tools or database credentials are needed. Before
each call the runner checks the lower of the requested budget and the unused portion of
the USD 10 M3 allowance. It uses the case's verified token bounds and the verified
rates to reserve the maximum charge. It checks diagnostics again immediately
before recording each reservation and flushes the reservation to disk before
provider dispatch.

A verified usage receipt settles to the conservative charge calculated from the
configured upper-bound rates. Missing usage, transport errors and interrupted calls hold
the full reservation. Malformed wire JSON can produce an ambiguous transport failure.
Invalid usage identified by the adapter or a charge beyond the verified bound halts
further attempts. Review it against the provider's bill. An incorrect answer or failed
dispatch ends the attempt. Even when every result so far passes, the runner exits
unsuccessfully if it cannot reserve the next case.

The journal lock serializes attempts. If an interruption leaves `M3.lock` in place,
confirm that the original process has terminated and that the original journal is
intact before removing only the lock directory. A reservation without a result blocks
new attempts even after lock removal. During recovery, keep the runner stopped until
the provider's final bill has been reconciled and the billing bounds have been
reverified. If the original journal is intact and ends with the unresolved reservation,
append a single compact, newline-terminated record while no runner is active.

```json
{"kind":"reconcile","caseId":"synthetic-cap-table-lookup","costUsdMicros":150,"billingEvidence":"local-review-2"}
```

Record the outstanding case ID, the higher of the full reservation and the independently
verified final charge in USD millionths, and a private reference to the reconciliation.
Round the confirmed charge up. Keep all existing records and the original attempt ID.
Refresh `M3-billing.json` and set its `recoveryEvidence` to the same reference so the
runner requires the refreshed verification. When final billing remains uncertain,
the original journal is invalid or it records a halt, leave the suite stopped. Any
further live spending after a halt requires milestone review of the provider bill and
the bounds that failed.

Retain the case result rows, the journal and the billing evidence as the review
evidence. The runner reports only the case ID, pass status and charged or held
`costUsdMicros` for each dispatched case. It exits non-zero on refusal or failure.
Keep credentials, provider payloads and configuration values out of published evidence.
The live runner uses the existing dependencies listed above and the Node standard library.
