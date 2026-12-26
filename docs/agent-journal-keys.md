# Agent journal company keys

The private worker resolves the same wrapped company key that Vault uses. Migration 05210
adds two service-role RPCs. Each successful call returns one row with `company_id`, `run_id`,
and `wrapped_key`. The worker checks the returned identifiers against its trusted binding
before unwrapping the envelope.

- `resolve_agent_run_journal_key` takes the T17 interactive journal binding (company, actor,
  membership ID and exact version, workspace, task, run, and verified session claims). T105
  checks the stored run provenance, the original grant and the viewer's live session.
  The same actor can read a terminal run from a later session under the exact original
  grant. Sensitive history release still requires the T105 audit and confirmation.
- `resolve_agent_job_journal_key` takes the T55 journal binding (company, run, job, lease
  token, invocation ID, fence, action, and decision). Both action and decision are null for
  a sweep, which must have its exact active enrollment. A decision job needs its exact
  action and decision and can only resolve a stored key.

Both calls read the stored envelope when `p_wrapped_key` is omitted or SQL null. The
interactive RPC also takes optional `p_invocation_id` and `p_fence` as a pair. The worker
supplies both with a candidate, along with the original run session. A sweep supplies its
live lease and invocation binding with the candidate.

A valid candidate can initialize the company key while the eligible invocation is active
and the company has no stored key or encrypted journal entries. Company and authority locks
order initialization with Vault writes, journal appends, and authority changes. An already
stored envelope wins, and the RPC checks expiry again before returning the result. A missing
key on a read or amid existing journal data fails closed.

Use the deployment's existing worker service-role credential and `APP_ENCRYPTION_KEY`
configuration. The existing wrapper authenticates the envelope for the authorized company
in the worker. The worker clears the raw key when finished. The RPCs are private to the
worker, and the Vault key table retains its direct access denial. This migration adds no
dependencies, licence obligations, or configuration variables.

[Company key wrapping](decisions/0003-company-key-wrapping.md) ·
[Leased journal authority](agent-job-history.md) ·
[Interactive history access](agent-history-access.md)
