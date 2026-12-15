# 0018 First paint for confirmed simulator results

The design guide calls for rolling changed digits and for motionless first paint of data tables.
A fresh simulator result follows the first-paint rule. The guide now limits digit rolls to in-place
updates of an already visible value and calls for immediate final values under reduced motion.
It retains the desktop side-by-side layout, compact stacking and keyboard access.
[Components](../DESIGN.md#4-components) · [Motion](../DESIGN.md#6-motion)

## Result lifecycle

- Editing inputs clears the interactive form's previous calculation. In the duplicate editor,
  the authorized original remains visible as its own saved result. The form also clears its
  result on submission. After explicit confirmation, the server checks
  current authority and the bound opening and runs the deterministic engine. On success the
  table first paints with the new values and exact figures available for inspection. While the
  calculation is pending or if it fails, the view shows status or an error without the old
  table. The language entry point also waits for explicit confirmation before it renders a result.
  [Interactive form](../../apps/web/app/%28workspace%29/equity/simulator/scenario-form.tsx#L40-L64) ·
  [Confirmation action](../../apps/web/app/%28workspace%29/equity/simulator/server.tsx#L119-L190) ·
  [Authorized calculation](../../apps/web/lib/equity/simulator-session.ts) ·
  [Question confirmation](../../apps/web/app/%28workspace%29/equity/simulator/question/actions.tsx#L49-L77)
- Opening saved scenarios uses audited owner access and replays the recorded basis. Comparing two
  copies displays both results and the engine's explicit closing differences. An approved
  recipient gets a read-only server-rendered replay after current authority is checked against the
  recorded share. Each of these tables first appears with its final values. The before and after
  columns describe ownership within one scenario, and the saved comparison describes differences
  between two deliberately selected copies.
  [Saved results and duplicate editor](../../apps/web/app/%28workspace%29/equity/simulator/saved/page.tsx#L49-L109) ·
  [Private replay and comparison](../../apps/web/lib/equity/private-scenario-reader.ts#L265-L351) ·
  [Shared result](../../apps/web/app/%28workspace%29/equity/shared/open-shared-result.tsx) ·
  [Share authorization and replay](../shared-scenario-reader.md#preparing-the-saved-revision) ·
  [Static result component](../../apps/web/components/equity/simulation-results/index.tsx)

## Tradeoff and verification

Clearing the old table gives up an animated cue for changes between runs. It keeps figures from a
prior confirmation or intermediate digits off screen while the inputs are being edited or the
next run is pending. Revisit when a future design intentionally updates a still-visible result
within the same authorization context. Any digit motion must preserve exact values, keyboard
access and reduced-motion behavior.

The browser case “edits the published SAFE scenario at compact width” checks absence before
confirmation and after an edit, exact figures after both runs, keyboard scrolling and zero result
animations with reduced motion. The case “saves, reopens, edits and compares private copies”
covers private replay and comparison. Other browser cases cover read-only shares and revocation
and explicit confirmation of edited language inputs. The unit tests render production-engine
output and assert exact figures for the published example and changed inputs.
[Simulator and private scenario browser checks](../../apps/web/e2e/simulator.equity.spec.ts) ·
[Share browser check](../../apps/web/e2e/scenario-sharing.equity.spec.ts#L246-L275) ·
[Language browser check](../../apps/web/e2e/simulator-question.equity.spec.ts#L7) ·
[Result unit checks](../../apps/web/components/equity/simulation-results/simulation-results.test.tsx#L140)

Existing Equity permissions govern calculation and the existing saved and shared access checks
govern replay. Scenarios have no ledger write path. This documentation change adds no runtime
behavior, configuration, dependencies or licence obligations.
[EQ-13 through EQ-16](../PRODUCT.md#3-equity-workspace) ·
[Repository licence](../../LICENSE)
