# Offline agent evaluations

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
