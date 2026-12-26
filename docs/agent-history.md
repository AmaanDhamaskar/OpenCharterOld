# Encrypted agent run history

Migration 04100 stores ordered events and graph snapshots in
`opencharter_private.agent_run_events`. Every event references its exact company and run. The
event's actor comes from the immutable run registry. PostgreSQL assigns the event timestamp.
Update and delete triggers preserve the original journal, and the table blocks truncation.
[Run storage](agent-runs.md)

## Worker access

Only the trusted worker's `service_role` can execute `append_agent_run_event` and
`read_agent_run_events`. Every direct table operation is denied. Both routines require the company,
actor, exact membership UUID and microsecond version, workspace, task and run UUID. Pass the
actor's verified `sub`, `role`, `is_anonymous` and `session_id` claims in
`p_verified_claims`. The worker must verify the initiating user's token before deriving these
claims. Keep the bearer token and private keys outside the journal and RPC arguments.
Use the membership version string unchanged to preserve microseconds.

The routines check the actor's current role and workspace permissions, exact membership,
confirmed account and unexpired Auth session. A membership edit or revocation, sign-out, an
unconfirmed account or a current ban closes access. The saved provenance is retained.
These entry points serve interactive runs. A legacy run without an exact task and scheduled
runs require other authority paths. Workers still need to check current resource permissions
before exposing history or using replayed data to act.
[Interactive run authority](agent-run-authority.md)

## Append and replay

Generate a unique payload UUID before encrypting an event. Call `sealAgentPayload` from
`@opencharter/signing` with the verified company, run, payload UUID and purpose. The five
purposes are `input`, `tool-request`, `tool-result`, `output` and `checkpoint`.
Use a separate event and payload UUID for each checkpoint revision. The database validates
the four-field format 1 envelope and canonical unpadded Base64url. It accepts up to 8 MiB of
raw ciphertext, corresponding to 11,184,811 encoded ciphertext characters. The worker
authenticates the ciphertext against its expected context before using it.
[Agent payload encryption](decisions/0020-agent-encryption.md)

- New events accept consecutive integer sequence numbers starting at 1. Appends serialize
  on the run row and check its state under that lock. The lock order follows run creation:
  company, membership, Auth account and session, then run.
- An exact retry returns the same metadata receipt, including the original actor and
  timestamp. Keep the original sequence, payload UUID, purpose and sealed JSON envelope for
  retry. Sealing again produces a fresh nonce and conflicts. Payload UUIDs are reserved
  within a company. Reusing a UUID with a different run, sequence, purpose or envelope fails.
  Each append and retry requires current authority and a queued or running run.
- Read pages in sequence order with `p_after_sequence = 0` for the first page and the last
  delivered sequence as the next cursor. The page limit is 1 to 4 events, up to 32 MiB of
  raw ciphertext per page. A current actor's worker can read terminal history. Each page
  checks authority again. Replays of active runs can see later appends on subsequent pages.
- Open the envelope inside the worker with the verified company key and the expected
  event context. Keep prompts, tool exchanges and checkpoints private until an authorized
  server path has checked current source permissions and selected what it may disclose.
  This migration stores checkpoint bytes for later replay. Graph decoding and restoration
  are integrated separately.

The database runner discovers the rollback-isolated tests automatically. This migration adds
no settings or dependencies. Encryption uses the existing server-side
`APP_ENCRYPTION_KEY` and AGPL-3.0-or-later signing package.
[Database tests](../supabase/tests/agent_history.sql)
