# Interactive agent run authority

Migration 04000 adds two authenticated RPCs. Both take the explicit company and actor UUIDs, exact
membership UUID and microsecond version, workspace, and task. Keep the version as a timestamp string
through the API. A JavaScript `Date` loses microseconds. The database resolves the actor from
Supabase Auth and requires the supplied actor to match.

- `create_agent_run` also takes a UUID request ID. Generate one for the user's selected task and
  keep it for retries. The first successful call issues a queued run with zero usage. For 15 minutes
  after creation, an exact retry by the same actor in the same company returns that run under the
  current grant. Changing the task, workspace or grant fails. An expired request ID remains
  reserved in its company and actor scope.
- `read_agent_run` also takes the returned run UUID. It matches the same company, actor, grant,
  workspace and task saved at creation. It rechecks current authority every time, including after
  the create retry period. A missing or mismatched run and a stale grant all return an authorization
  error.

Both RPCs return one row with `run_id`, `workspace_scope`, `task`, `status` and `created_at`.
The public entry points are interactive. They accept the five interactive task names from the core
catalogue and enforce its role, workspace and task rules. A Compliance obligations run and a
Compliance closure proposal run have different task bindings. The registry also constrains the
fixed task names of the two scheduled kinds. Scheduling and provider state use later integration
paths. [Core agent grant catalogue](agent-grants.md)

## Confirm the original registration

Migration 05155 adds `verify_agent_run_registration` for the private route. Call it with the
user's verified access token and pass the same company, actor, membership ID, exact version,
workspace and task as registration, plus both `p_request_id` and `p_run_id`. Use the token from
the original Auth session. A session from a second sign-in for the same user cannot confirm the
registration.

The RPC checks the live T07 grant and T77 session binding and returns the same five receipt
fields as `create_agent_run`. The stored interactive run must be queued or running and less
than 15 minutes old according to the database clock. A mismatch, missing provenance or an
expired registration returns SQLSTATE `42501`. This check reads the registry without creating or
updating a run, acquiring an invocation or adding a journal entry. The receipt describes the run
at the time of the check. Dispatch still requires the [worker invocation checks](agent-invocations.md).

Apply migration 05155 using the existing deployment process. It adds no configuration or
dependencies and uses the repository's AGPL-3.0-or-later licence.
[Rollback tests](../supabase/tests/agent_run_registration_check.sql)

## Live checks

Call the RPCs over the Supabase Data API with the user's verified access token. They require the
`authenticated` role, a boolean `is_anonymous: false` claim, a confirmed email and a current Auth
session owned by the actor. Sign-out, session expiry, account deletion, a ban in effect and anonymous
accounts block access. The request ID and run UUID are identifiers. Every request needs the user's
current authority. [Supabase sessions](https://supabase.com/docs/guides/auth/sessions)

Run creation takes a key-share lock on the company first, following the lock order used by access
changes. The private grant check then locks the exact membership, Auth account and session in that
order. It uses read committed isolation and confirms authority on the locked rows. A unique request key
serializes concurrent creation. The create RPC rechecks time-sensitive Auth conditions after any
wait on that key. Locks last through the transaction. A grant edit advances the membership version.
Restoring its former role or scope or inviting the actor back leaves existing runs bound to the
original grant. Re-derive the tool grant from the exact run task and verified current membership,
then check resource authorization at dispatch. An effect still needs an exact recorded approval.
[Membership versions](membership-versions.md)

Pre-04000 rows retain their original history. Their task and request ID are unknown, so the
interactive RPCs cannot resume them. The registry's direct table grants and deny policies still
apply. [Registry storage](agent-runs.md)

The database runner automatically includes the rollback suite. There are no deployment settings
or new dependencies. The migration code uses the repository's AGPL-3.0-or-later licence.
[Database suite](../supabase/tests/agent_run_authority.sql)

The verify workflow also runs a two-session regression in a disposable Postgres container. It waits
until run creation blocks behind the company lock, then commits an approved revocation and verifies
that the stale grant creates no run. Run it with `bash scripts/db/agent_run_authority_race.sh` when
the workflow's pinned Supabase Postgres image is available locally.
