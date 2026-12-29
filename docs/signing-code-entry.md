# Original signing code entry

Migration 05640 resolves the original assigned code entry inside the private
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
- `current` is the generation-two code-entry context and its four command
  proof verifiers. The challenge contains the T13 scope, invitation and
  challenge identifiers, invitation verifier and original deadlines.
- `retained` is the separate generation-one redemption source and continue
  verifier, first result generation and identifiers, and its original
  retention deadline.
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
  retained source. The original invitation expiry caps that source.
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

Both functions are private invokers with explicit execute revocations.
[T87](signing-sql-privacy.md) applies to every bind, failure and transaction
boundary. Use its fixed diagnostic mapping and keep all private values and
raw database diagnostics out of logs. The production lane still requires
the qualified T88 wrapper, exact row privileges and browser integration
checks. Existing worker configuration and key custody apply. This task
adds no dependencies and uses the repository's AGPL-3.0-or-later licence.
