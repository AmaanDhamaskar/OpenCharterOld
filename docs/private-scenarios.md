# Private Equity scenarios

A save creates an immutable named copy of confirmed simulation inputs. Each copy belongs to the
company, verified user and membership grant that created it. An admin or a member assigned Equity
can save and read their own copies. Counsel and finance can read the Equity ledger when assigned
that scope. Private copies require the scenario management permission in
[Equity access](equity-access.md).

## Save from the trusted worker

1. Verify the original bearer through Supabase Auth. Require a signed subject and a JSON boolean
   `is_anonymous: false`. Derive the company and the exact membership ID and version from the
   authenticated workspace. Preserve `updated_at` at microsecond precision and check T04's
   `canManagePrivateScenarios` permission against the live grant.
2. Use a strict, bounded parser for the complete T40 input contract. Reject unknown fields,
   unsupported terms, noncanonical numbers and requests that mix scope or authority into the
   inputs. Preserve exact decimal strings and explicit dates, rounding and other choices.
   Recompute the scenario on the authorized current ledger through the versioned T40 engine.
   Use the user's confirmed inputs and refuse a save if validation or recomputation fails.
3. Call `save_private_scenario` with the worker service credential, the independently verified
   subject and its claims, exact grant, stable submission UUID, name, exact baseline revision
   and envelope. Forward only the verified `sub` and `is_anonymous` claims. The worker generates
   the submission UUID for an intent and retains it across retries. Send a new UUID to make a
   separate copy, including a copy with the same name and inputs.

The version 1 envelope has exactly three keys. `version` is the JSON number `1`,
`engine_version` is the T40 contract and replay identifier, and `inputs` is the strict T40 input
object. Engine version identifiers contain 1 to 64 ASCII letters, digits, dots, underscores or
hyphens, starting with a letter or digit. The envelope is limited to 65,536 bytes of PostgreSQL
JSONB text. Names contain 1 to 120 characters, without leading or trailing spaces or ASCII
control characters. The database validates the framing. The worker owns validation of every
input field and excludes derived ownership, outputs, copied ledger rows, schemas, credentials
and executable content from the payload.

Save checks current Auth user status, company, grant ID and version, management permission and
the ledger head while holding the posting lock and shared Auth user and membership locks.
Revision zero denotes the empty ledger. Positive revisions reference the exact immutable posting
in the same company. Send revision values as exact decimal strings across JSON boundaries.
A retry under the same grant, revision and submission UUID returns the existing scenario UUID
if the name and envelope match. Changed contents conflict. A newer posting makes a pending save
stale, including a retry. Use an authorized list to recover a save with an ambiguous receipt.
Any new save requires a newly verified current baseline and confirmed simulation inputs.

## List, reopen and replay

Use the original authenticated bearer with `list_private_scenarios` and
`open_private_scenario`. Supply the verified company and current grant ID and exact version.
The list returns at most 100 metadata records in ascending UUID order. Pass the last UUID as
`p_after_id` for the next page. Reopen takes a scenario UUID and returns the same metadata plus
the envelope. The current grant must be the owner's original grant ID. A scope change requires
current management permission and a fresh grant version. A replacement grant cannot recover
private copies from a retired grant.

T44 revalidates the envelope and chooses the exact T40 replay version. Replay uses a scoped,
complete ledger prefix through the saved revision, ordered by numerical revision and position.
Use the original authenticated bearer and exact grant to read the OCF projection described in
[Reading the Equity ledger](equity-reading.md). The existing head-bound reader requires an
explicit historical-prefix mode before T44 can use it for this purpose. Apply the same byte and
row limits, continuity and completeness checks to the selected prefix. Revision zero has no OCF
rows. Recheck the original bearer, workspace and grant before releasing the result. Reject an
unavailable prefix, unsupported engine version, changed authority or failed validation.
Later postings leave earlier prefixes replayable. T40 recomputes results from the prefix and
confirmed inputs. Comparisons and duplicates in T44 use that same read contract. Creation of a
duplicate still requires a current baseline and a new confirmation when the head has advanced.

The scenario table denies direct access. The save, list and reopen RPCs record actor, company,
action, resource and timestamp in the same transaction as the authorized operation. Lists audit
the company collection, including empty results. Individual saves and opens audit the scenario
UUID. The audit details omit names, inputs, outputs, ledger contents and claims. Scenario RPCs
have no ledger mutation or share path. T43 owns authorized sharing under
[decision 0013](decisions/0013-equity-boundaries.md).

Apply migration `20261201003000_private_scenarios.sql` after the existing Equity migrations. The
change uses the existing Supabase roles and audit log. It adds no configuration or dependencies.
The migration and tests are licensed under AGPL-3.0-or-later.
