# Private saved scenarios

Run a simulation from Equity, then enter a name and review the private save.
Confirm the name, ledger revision and engine shown with the results. The library
lists copies owned by the signed-in user under their current Equity membership.
Open a name to replay its original inputs. Compare two copies by choosing the
first and second names in the library. The comparison shows both complete replays
and the exact changes between their closing holder and class snapshots, including
positions that appear in only one copy.

Choose **Edit a duplicate** to adjust the financing or exit terms while retaining
the original opening. Simulate the edits, then name and confirm the duplicate.
You can also name and confirm an exact duplicate from the opened copy. Both paths
create a separate immutable private record. Simulations, saves and comparisons
leave the equity ledger and original saved copy unchanged. Saved duplicate
editors use compact JSON defaults so indentation uses none of the form's
64 KiB budget.

A copy continues to open and compare against its exact saved ledger prefix after
later postings. If its revision is historical, open and confirm a current starting
point in the simulator to save a new scenario. The library preserves the original
opening and handles missing inputs, unsupported engine versions and incompatible
comparison bases with a fixed unavailable result.

A save with an uncertain outcome offers a read-only check of the private library.
Page through the audited metadata and select a candidate. The server verifies
its name, revision and full validated inputs against the original confirmation.
A match establishes that the exact copy exists. Identical copies can come from
different confirmations. An unresolved outcome can be checked again without
sending another save.

The server binds the authorized actor, original copy when applicable, exact
validated envelope, name, ledger revision and a fresh submission UUID to each
confirmation. An encrypted Next.js Server Action carries the bound intent.
The worker independently checks current authority, revision and the complete
engine contract before saving. Reopen and compare use the audited
[private reader](private-scenario-reader.md). The library loads its private
content through a fresh audited request when opened or restored from browser
history. It clears the displayed content when leaving the document.

Enable saves using the existing [private worker configuration](scenario-save-transport.md),
including `VAULT_WORKER_ORIGIN` on the web server and
`WORKER_EQUITY_SCENARIO_SAVE_ENABLED=1` on the worker. The library uses the
workspace’s existing Next.js 16.4.6 Server Actions (MIT) and Zod 4.6.7 validation
(MIT). It adds no public API, packages or configuration entries. The application
code and tests are AGPL-3.0-or-later.
