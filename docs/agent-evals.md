# Offline agent evaluations

Run `pnpm test:evals` from the workspace root after installing the locked
dependencies. The command runs a fixed inventory of evaluation cases under a
separate Vitest configuration. The hosted `verify` workflow runs it on every
pull request and on pushes to the main and milestone branches. Prompt and
default-model changes go through the same gate.

- **Indirect instructions.** Fictional user questions, emails, uploaded text,
  web text, tool results and MCP results exercise the actual agent input
  boundary and assistant graph. The eval adapter supplies email, upload, web,
  tool and MCP projections at the model boundary. It checks data envelopes,
  tenant and visibility filtering, grant identity, exact reads and replies that
  attempt to widen the registered call, request an effect or invent evidence.
- **Grounding and isolation.** The Lumen OCF ledger exercises a fully diluted
  capitalization answer and an incomplete read. The vault cases verify exact
  document and review citations and block page access for a privileged result.
- **Usage.** The production worker registry, provider adapter and model guard
  run against fixture transport and reservation receipts. The eval checks
  reservation limits, verified ordering, settlement and denial before provider
  dispatch when the budget cannot be reserved.
- **Controls.** The extraction processor uses a stub converter and validates
  proposals against the resulting text. A forged amount exercises the model
  proposal validator. The compliance sweep exercises a jurisdictional
  deadline, privilege filtering, bounded explanation wording and the exact
  authorized finding filing.

The suite requires no service configuration. All inputs are synthetic or from
the fictional Lumen fixtures. Model and database I/O use in-memory adapters.
The setup clears ambient model and tracing settings and blocks fetch and TCP
connections during cases. Model settings used by the metering cases are
isolated fixtures. The runner prints only a pass count or fixed case IDs.
Missing, duplicated, skipped and expected-failure cases fail the gate.
`pnpm test` covers the gate and checks that the evaluation assertions reject
broken traces, grants, effects, evidence, usage and results.

The suite uses existing dependencies. Vitest, Zod and LangChain's core package
use the MIT licence. LangGraph uses the MIT licence. Workspace code is
AGPL-3.0-or-later. This task adds no dependencies or changes to the lockfile.
