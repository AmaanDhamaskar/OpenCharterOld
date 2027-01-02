# Approve a checked standard set for sealing

After the independently checked T251 manifest, a current administrator
makes a fresh, explicit `approve-standard-seal` decision for the complete
ordered candidate set. The send decision and T254 freeze only authorize
their original operations. The administrator may be the same person who
approved the send. Their later confirmation is a separate observation with
its own identity and deadline.

The trusted member broker verifies the bearer and exact workspace with the
[T136 member contract](signing-member-bearer.md). Its human observer validates
the explicit confirmation of the presented T251 manifest and stores a scoped
digest of the approved body. The body commits to the action, original T254
scope, attempt and operation, the new decision and operation IDs, the
administrator and original session, the exact membership version and Auth
generation, deployment and service versions, the attested civil time zone,
the nonce, certificate selection and complete slot list. Generate a new
UUIDv4 operation and a fresh 32-byte nonce, and bind both to the member
confirmation. The decision ID differs from the send, freeze and accepting
operations. Encode each slot as an ordered array containing slot number,
document, source version, candidate resource, ciphertext version, encrypted
frame digest, checked whole-PDF digest, covered-byte digest and PDF length.

An independent verifier authenticates the original T223 consume, recomputes
[T251](signing-standard-manifest.md) over the full checked set, authenticates
the exact candidate ciphertext versions and compares every approved slot.
It verifies the trusted member and workload evidence for the same request.
The human observer, verifier and finalizer use distinct database principals.
The verifier commits its proof separately. The proof pins the UTF-8 binary
request, fixed SQL statement, physical backend, transaction, login, executor
and unique supervisor admission and permit. The proof covers the original
member session, private service identity, exact manifest, complete encrypted
candidate references and all deadlines. Verification, protected storage and
network observations take place outside the accepting locks.

The [T258 certificate control](signing-certificate-changes.md) must supply
the current reconciled primary selection and original supervisor admission.
The scoped primary projection records deployment, company, active status,
window and an ordered tuple of generation, version, leaf fingerprint, key
identity, checkpoint record digest, certificate set digest, report digest,
permanent binding digest, reconciled receipt digest and supervisor epoch.
The control plane must maintain that projection with the primary transition
under the company and certificate scope locks. The original supervisor
admission must bind the decision, manifest, attempt, operation, service,
epoch, generation and physical transaction. Its distinct live permit gates
COMMIT dispatch. Keep that admission through confirmed settlement or fenced
recovery. Closure before dispatch denies COMMIT and cancels admission.
Database locking and deadline checks complement that live control.

For the approving transaction, the fixed private executor uses Read
Committed and locks the T135 generation before the T51 company row. It
locks exact membership rows in ID order. It locks all applicable Auth user
rows in user ID order before checking the approver's T111 session and
revocation state. This includes the send administrator, signing reviewer
and any linked consent reviewer and author. It then locks the certificate
scope before the envelope and original committed T254 freeze. The T254
check revalidates the send, current review, linked approval, source,
contacts, roster and both signature and consent pairs against the same
frozen journal prefix.
The first instant outside either director's inclusive term also bounds
commit and recovery. Workload, certificate, token, session and freeze limits
bound use of the decision. The human observation has a 60-second acceptance
window, and the independent proof and terminal commit window are at most
five seconds.

One transaction appends the member's `seal_authorized` event and writes
the immutable decision, its restricted audit and receipt identifiers, and
the authorization for every checked slot. The event uses the exact manifest
digest and restricted audit ID, preserving the original signed prefix.
The deferred guard checks the original login, backend, transaction and
exclusive deadline at COMMIT. Apply T87 diagnostics and T113 commit
confirmation to the result. Resolve a lost acknowledgement through scoped
recovery on a fresh transaction and fresh verifier and supervisor checks.
Recovery requires the exact decision and its original still-eligible member
session, grant, Auth generation, certificate selection, attempt and approved
body. A private recovery record binds the fresh proof to the original
decision and queues the same deferred check on the recovering transaction.
The deadline is the earliest applicable fresh limit or the original
decision's validity deadline. The executor can release the original receipt
only after that transaction commits. Recovery appends no signing event.

The isolated invitation suite uses committed synthetic director journeys,
private observation and verifier logins, checked slot reference fixtures
and a fixture-only primary projection. A separate seal approver and an
earlier Auth user lock exercise the order across accounts. Delayed recovery
commits exercise fresh permit and session expiry. The observer, candidate storage,
member bearer and certificate supervisor inputs in this suite are simulated.
The disposable database uses owner execution for the unfiltered T135/T111
lookups and the T10 journal append. The T254/T259 executor runs with RLS
for scoped checks and decision, proof and slot access. A deployed privilege,
driver, human interaction and control-plane profile remain separate
qualification requirements.

The migration grants no production access and adds no runtime settings or
dependencies. The licence remains AGPL-3.0-or-later. Issuer keys, governance
closure, ledger changes and publication belong to later separately authorized
operations.
