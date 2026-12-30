# Initial signing code entry

Migrations 05640 and 05650 resolve the assigned code entry inside the private
credential worker. It supports the initial signer and secure-send viewer
created by [T163](signing-guest-redemption.md#first-code-transaction). The
existing [T88](signing-service.md) workload authentication, qualified PostgreSQL
login and physical session checks apply before entering either function.
Resolve the company, exact public HTTPS origin, active T155 proof-key generation,
active T13 credential key version, service principal and route in trusted
worker context. Keep that context and its deadline current through commit.
The issuance service principal is stable across worker instances.

## Hint and locked entry

Call `read_initial_signing_code_entry` with the company, origin, proof-key
generation and flow selector. The assigned T162 row, T161 work, T35 challenge
and exact invitation parent supply the closed result.

- `binding` is the original T155 binding with the cookie and tab verifiers.
- `current` is the latest code-entry context and its four command
  proof verifiers. A new assignment starts at generation two. The challenge contains the T13 scope, invitation and
  challenge identifiers, invitation verifier and original deadlines.
- `retained` is the separate generation-one redemption source and continue
  verifier, first result generation and identifiers, and its original
  retention deadline. The value becomes null after committed retirement.
- `correlation` carries the original work operation, issuance command and
  credential key version. It identifies evidence of the prior committed
  issuance, including when issuance ran inside a savepoint.

Apply [T120 ingress checks](signing-browser-requests.md), including matching
Origin, route and selected cookie and tab. Treat the hint as staleable and
keep the verifiers and correlation private. It can exist after credential
invalidation, and it carries no challenge comparison verifier, mailbox,
raw proof, code or worker custody. A selector and correlation confer no
authority.

Call `lock_initial_signing_code_entry` on one qualified Read Committed
connection. Pass the same company, origin, proof generation and flow
along with the independently pinned credential key version, service
principal, sign or view route purpose, command, challenge selector, live
authority deadline in epoch milliseconds and exact hint. Verify, resend
and logout require the current challenge selector. A continuation of the
initial redemption requires a null source selector.

The function locks the company first. T141 acquires the applicable T51
membership locks in grant ID order and checks exact membership versions,
account state, the approved intent and decision, review authority, consent
link and reviewed assignment. The invoker holds the exact assignment
`FOR NO KEY UPDATE`, then locks the original invitation, current challenge
and assigned flow. Fresh statements after waits resolve the same committed
T161 operation and T155 projection and recheck the invitation and challenge
dispositions, role, review, assignment, active generations, and null
attempt. An unchanged role and scope with a different grant version fails
the check. The caller retains the locks through commit.

## Eligibility and remaining checks

The locked result contains `entry` with the same four projected sections,
`checkedAt` and `eligibleUntil` in UTC epoch milliseconds, and the closed
T155 `live` result. The function samples wall time after the locks and
rejects deadline equality.

- Verify requires an open challenge under five failures and within its own
  lifetime as well as the live review, flow and workload bounds.
- Continue requires that same open, eligible challenge plus the live
  retained source. The original invitation expiry caps that source. An
  expired verifier in a stale hint confers no authority.
- Resend and pending logout can resolve the assigned challenge while it
  remains open after expiry or at the failure limit. The challenge's
  immutable expiry and the `live.challenge.state` value describe those
  independent facts. The live review, flow and worker bounds still apply.

All four commands require a consumed, unsuperseded and unrevoked invitation.
The original invitation's expiry after consumption ends redemption
continuation. Verification, resend and logout keep their independent
deadlines. T176 custody, code dispatch windows and transport observations
govern delivery. They supply no current code-entry authority.

Under the accepting transaction's locks, verify the appropriate fresh T155
proofs with the locked entry and trusted time. Use `verifyRetainedContinue`
with the original pinned authenticated capability for continuation. Recheck
the [T79 review commitment](signing-review-commitment.md), approved mailbox
and source, [T117 roster](signing-roster.md) when applicable, release policy
and stage before subsequent operations. T42 metering eligibility, code
comparison, writes, any guest session and browser release belong to their
separate reviewed commands. Recheck their deadlines and require the
appropriate confirmed commit before any release.

The database commands are private invokers with explicit execute revocations.
[T87](signing-sql-privacy.md) applies to every bind, failure and transaction
boundary. Use its fixed diagnostic mapping and keep all private values and
raw database diagnostics out of logs. The production lane still requires
the qualified T88 wrapper, exact row privileges and browser integration
checks. Existing worker configuration and key custody apply.

## Continue after a lost redemption response

Use the original document's cookie, tab and retained redeem-stage continue
proof and a null source challenge selector. The sequence is a strictly
increasing unsigned 32-bit integer. The worker independently pins the
original authenticated redemption capability and committed issuance
correlation under the T183 locks.

1. Call `prepare_signing_code_entry_transition` on a qualified Read Committed
   connection with the same T183 inputs, command `continue`, one fresh worker
   operation UUID and the requested sequence. The result adds `proofCheck` to
   the locked entry. This preparation belongs to the same physical connection,
   SQL role, top-level transaction, command, generation and operation. The
   database rejects an unfinished preparation at commit.
2. Check the source using T155 `verifyRetainedContinue` and the locked binding,
   current bundle, retained source, live eligibility and database time. Use
   the same checked time with `issueCodeEntry`, supplying the locked binding,
   current bundle, immutable challenge and current bundle expiry. The
   original durable expiry is carried forward. The review, challenge,
   retained-source and workload deadlines still bound this transition.
3. Call `finish_signing_code_entry_transition` with the same inputs,
   `proofCheck` plus `verified: true`, and the exact T155 durable result.
   Supply the positive verdict only after checking that exact operation.
   The database reruns T183 under the held locks, verifies the verdict
   coordinates and exact durable shape, checks verifier reuse, and installs
   the new generation and sequence together. The database samples wall time
   again before returning. Keep the live bounds current through commit.
4. Release only the fresh in-memory command proofs after confirmed commit.
   On a lost response, resolve the latest committed entry and check the
   original retained proof again with a higher sequence. A stale hint,
   repeated sequence, or overflow fails closed. An uncertain commit confers
   no permission to release a provisionally prepared bundle.

T162 keeps the original assignment and issuance history. The current
overlay has one tenant-qualified row per flow, starting at assignment.
The lookup requires that row before resolving any generation. Rotation
keeps the original binding, source deadline, correlation and immutable
challenge. It updates
none of the mailbox, dispatch-attempt, metering, receipt, session or
journal state. A prior ordinary command generation cannot be used again.
T174 still uses the original issuance and custody if a first dispatch is
eligible. The dispatch deadline and receipt recovery remain tied to that
original operation.

## Retire the retained source

For an admitted successor, prepare the same transition with command
`verify`, `resend` or `logout`, the current challenge selector, and a null
sequence. Verify the exact current T155 command under lock. Finish with
the checked verdict and null durable payload. The finish records an
irreversible retirement and fences any new T174 first dispatch while
preserving the latest command bundle and the historical dispatch lookup.
Resend retirement leaves the ordinary command deadlines in place.
Verification retirement also consumes the generation as described below.
For logout, T215 revokes the challenge in the same transaction as source
retirement. Commit successor admission and retirement before doing subsequent
work. A later failure must occur in a separate transaction. Source retirement
alone confers no permission to compare a code or release a response.

### End the exact pending code entry

For a T166 logout with a non-null challenge selector, T216 uses the current
hint and the T184 prepare and finish calls with command `logout`, a fresh
worker operation UUID and null sequence and durable payload. Under the locks,
match the exact company, origin, route family, active key generations and
challenge. Use T155 `verifyCurrent` to establish the cookie, initiating tab
and logout command proofs against the locked projection and live time. Submit
the positive verdict only on the same physical session, under the original
workload and in the original transaction.

T215 retires the retained source and revokes the exact pending T35 challenge
together. The locked generation can be the original bundle, a T184
continuation or a T212 retry. The guest may exit after the challenge expires
or reaches five failures while the current logout deadline and live review
and workload authority still hold. Verification and replacement are fenced.
An already admitted verification owns its generation. Logout preserves that
admission, verified sessions, counters, receipts, journal and existing delivery
evidence. Historical dispatch recovery remains available for the exact attempt.

Finish returns only `{"status":"revoked"}`, which is tentative until the
original transaction commits. T216 must confirm that commit before expiring
only the selected flow's cookies. A denied or unconfirmed request gets the
generic response without cookie expiry. The null challenge shape uses the
[unassigned start operation](signing-guest-start.md#end-the-exact-unassigned-start).
T87 applies to all private binds and diagnostics. T215 adds no configuration,
dependencies or licence changes.

Call `retire_invalidated_signing_code_source` with the exact tenant, flow,
challenge, issuance command, code operation and service principal when
invalidating a bound source. The command follows the company, T51 grant,
account, review, assignment and credential lock order and checks the
original decision and its current bound authority. It can record
retirement on loss of the bound grant, account or review authority, on
terminal invitation or challenge state, on exhaustion, or at the source
deadline. A stale request or an expired request deadline supplies no
invalidation evidence.

For a change that invalidates bound authority, the qualified writer records
retirement for each affected source under the same lock order and commits
it with the invalidation. An existing verification admission for the exact
current generation is invalidated in that transaction, including when its
source is already retired. The invalidation preserves the original claim
and is irreversible. Restoring the authority later leaves the source
retired and the admission invalidated. T183 rechecks the live authority
required by each ordinary command separately.

Expiry of the retained source alone ends continuation. The consumed
invitation's deadline can pass while the challenge, flow and admitted
verification are still live. In that case the retirement command
leaves the verification eligible until its own exclusive deadline.

## Reserve and confirm an exclusive verification slot

Migration 05660 implements [T195](tasks/M4/M4-T195-signing-verify-admission.md)
for both initial signer and viewer assignments. Use the same T184
prepare and finish for command `verify`, with a fresh version 4 operation
UUID and a null sequence and durable payload. Bind the workload deadline
to the independently calculated T194 claim expiry. Match each coordinate
and check the fresh cookie, tab and verify command proofs against the
locked slot before submitting the positive verdict. All of these steps
run under the same company, membership, review, assignment, credential
and flow locks.

A successful finish returns only a tentative claim for the exact origin,
company, flow, challenge, command generation, operation and deadline.
It reserves the generation, binds the authenticated database login, and
retires the retained source in one transaction. The exclusive deadline
is the earliest live bound under the locks. Compare the tentative claim
to the worker's original T194 claim, recheck the worker deadline, and
require the original admission transaction's confirmed commit before
proceeding. An uncertain commit gives no permission to compare or resume
the verification. A rollback removes the tentative admission and its
retirement.

In a separate Read Committed transaction, reload the independent trusted
context and call `confirm_signing_code_verification_admission` with the
original claim coordinates and the prepared entry with `retained` set to
JSON null. It returns T194's closed committed admission and checks the
same login, tenant, generation, proof projection, initial challenge and
live workload under the existing locks. Confirmation has no comparison
inputs. The ordinary hint cannot resolve an admitted generation. The
future paired prepare and finish use `lock_admitted_signing_code_verification`
to recheck the same claim and its durable invalidation state, resolve
the original correlation under live locks and retain those locks
through commit. T196 adds the one-use comparison preparation and the T42
budget check.

The consumed generation stays unavailable to ordinary pending commands
and first dispatch even after cancellation, invalidation or expiry.
A failure after admission leaves the slot and retained-source retirement
committed. Admission and confirmation leave the T42 meter, T112 receipts,
guest sessions and signing journal intact.
T198 will finish with either one metered denial or one verified binding.
An eligible denial may install a fresh command generation for the same
challenge. That transition must preserve the retired source, the fixed
original correlation and the admission history. An exhausted, revoked or
expired operation cannot return to its old generation. Historical
recovery provides no authority to compare, charge, or release a reply.

The production wrapper, role qualification and browser activation
remain separate work. Existing worker configuration and key custody
apply. This migration adds no dependencies or licence changes.
