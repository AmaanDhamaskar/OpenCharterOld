# Signing delivery decisions

`opencharter_private.signing_delivery_decisions` keeps one immutable initial
administrator disposition for each tenant, envelope and review GUID. The
record binds the matching review number, purpose, mode, T04 commitment and
the exact immutable [T77 terms](signing-review-terms.md). It preserves the
administrator's user ID, reserved membership ID and complete PostgreSQL
membership version, including microseconds. Withdrawal makes the grant
ineligible for live use and leaves its reservation and decision history
available to private audit code. The reviewing and deciding actions are
separate. The same eligible administrator can perform both actions.

| Action | Review profile | Journal evidence |
| --- | --- | --- |
| `approve_send` | Standard or sealed signing | T10 `send_authorized` |
| `approve_share` | Standard secure send with viewer assignments | T10 `send_authorized` |
| `reject` | Any supported profile | The rejection row carries its own evidence ID |

The database assigns the trusted decision instant. It appends the
authorization and advances the T10 journal head in the same transaction
as a positive decision. The event carries the precise review GUID,
commitment, decision evidence ID and administrator's membership ID as the
member principal. The decision references its exact event sequence and
digest. A secure-send reader must resolve `approve_share` and the exact
viewer assignment and grants before considering a release. An authorization
event alone has no delivery authority. Rejection creates no authorization
event and prevents a subsequent approval on that review. A new decision
requires a new eligible review.

## Transaction and service boundary

The inserter takes the company lock in Read Committed. It resolves the
decision, reviewer, sealed assembler and applicable consent reviewer and
author grants, then takes their membership row locks in membership ID order.
Subsequent statements check the exact current grants through commit,
including same-role, same-scope changes. The T77 check fences the selected
review and any applicable T56 link. Only the current `reviewed` selection
qualifies. The database checks wall time under the locks against the strict
terms expiry, including when an approval appends journal evidence.

A later qualified [private service](signing-service.md) must authenticate the
current session independently and derive the user, company, action and
grant from its trusted authority. It must check the full grant and
required workspace scopes, recompute and verify [T79](signing-review-commitment.md),
and verify the exact protected sources and [T16 access grants](signing-grants.md),
recipient assignment, current mode policy, linked records, expiry and
revocation. It must authorize and commit the applicable audit and durable
receipt before dispatch or content release. Recover an uncertain commit
through a scoped read of the original operation and evidence identities,
review, grant and action. A repeated insert fails, and a confirmed historical
receipt still needs current eligibility checks before an effect.

Only private storage is installed. Browser roles and the shared worker
have no table or function grants. The insert guard uses fixed error
messages and the future writer requires [T87 qualification](signing-sql-privacy.md),
including bound parameters, a qualified session and diagnostic sinks,
failure handling through commit and independent receipt recovery. The
migration starts no job and changes no envelope lifecycle state. Guest
credentials, delivery and content release have separate service boundaries.
There are no new settings or dependencies. The repository's
AGPL-3.0-or-later licence applies.
