# Simulation results

Import `SimulationResults` from `apps/web/components/equity/simulation-results`
in a Server Component. Pass the successful `simulateScenario` value from
`@opencharter/equity/server` as `result`. The view displays hypothetical
financing and exit outcomes from one verified opening. It uses the engine’s
display strings for prices, ownership and payouts, with exact values next to
rounded figures. Both ownership footers show opening and closing fully diluted
totals and list the exact contributions from cash issuance, each conversion and
the pool increase. The financing breakdown labels fully diluted shares after
SAFE conversion separately from the shares issued by each SAFE.
The holder table counts the available option pool as its own row. The class
table includes it within its plan class.

[T41](tasks/M2/M2-T41-simulator-controls.md) owns the server authorization,
validation, input controls and browser coverage. Resolve the current
company and Equity grant, verify the exact ledger revision and cutoff, and
call the [simulation engine](equity-simulation.md) on the server. Render the view
only after a successful run. Handle denied reads, invalid inputs and failed
runs at the caller. Pass the fictional published preset as engine inputs.
Keep the input envelope, OCF prefix, engine errors and result object on the
server. The returned markup exposes the displayed ownership and financing
details to the authorized viewer.

[T44](tasks/M2/M2-T44-saved-scenarios.md) can render each authorized saved
scenario after recomputing it on its recorded basis. Use the equity engine to
compute comparisons across scenarios. [T45](tasks/M2/M2-T45-scenario-sharing.md)
requires separate recipient authorization on every read. Verify the signed-in
recipient, current access and approval for the exact snapshot and its expiry
before recomputing on the authorized T118 prefix and rendering. Possession of a
link gives no authority to render the result.

Tables have native captions and row and column headers. Narrow layouts can
scroll each table by keyboard with the first column held in view. The cash
allocation detail uses a native disclosure. Shared tokens supply both themes.
The view uses static layout without animation. Tests render production engine
results using fictional fixtures. This change adds no configuration,
dependencies or licence obligations. The application code remains
AGPL-3.0-or-later.
