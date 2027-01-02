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
dependencies. The licence remains AGPL-3.0-or-later. Private key custody, governance
closure, ledger changes and publication belong to later separately authorized
operations.

## Issue and stage each approved slot

Migration 05820 adds a fixed private invoker exchange. Each call starts in
Read Committed with a fresh, independently committed verifier observation.
The observation binds the fixed bound statement, exact binary request, live
T258 phase admission and distinct commit permit to the accepting backend,
transaction, login and executor. The verifier authenticates the workload
lane and records it in the proof along with the transaction binding. It
also authenticates the stable operation owner, operation admission and
lifetime. The [T88 certificate lane](signing-service.md#request-and-authority-boundaries)
uses its own database login and executor for claim, issue, settle, recover
and abort. The standard finalizer's lane authorizes and opens assembly.
SQL checks the verified workload against the phase and the calling
principals. It retains the original T254 freeze and T259 decision
principals and service versions as provenance.
The verifier checks the current T258 selection, the live phase and the authorized
operation through the qualified supervisor. The request commits to the
original T259 decision, T254 attempt, T251 manifest, certificate generation
and supervisor epoch. Treat supervisor IDs and expiry in the request as
verified projections. The deployment arbitrates dispatch and closure and
retains that admission through confirmed settlement.

Under the T259 lock order, each exchange rechecks the current Auth generation,
all locked authority membership snapshots, all applicable Auth accounts
before sessions, the original administrator session, the certificate scope,
the current envelope and frozen attempt, the administrator's recorded
decision and the exact authorized slot. Every write and sensitive read uses
the earliest applicable freeze, review, original approval, director term,
certificate, live session and token, workload, operation, verifier and
permit deadline. The deferred guard rechecks that deadline on standalone
COMMIT. The wrapper applies T87 diagnostics and T113 confirms commit before
the caller can use the result.

Claim binds the issuer's database principals, owner and admission to a
slot. The issue phase commits
a one-use dispatch record that resolves the covered digest from the approved
slot. Dispatch outside the database transaction only after that commit and
the live T258 check. Settlement requires the same operation, owner and
admission, plus independent verification of the bounded exact detached CMS
under the selected leaf and against the resolved covered bytes. It measures
the canonical T19 token, including delimiters and zero padding, independently
of the raw CMS digest. One transaction commits the immutable receipt, the
private staged CMS and a service `seal_issued` event referencing the receipt.
The frozen signed prefix remains intact.

If settlement acknowledgement is lost, recover the existing receipt on a new
qualified transaction with the original issuer principals, owner, operation
and slot under fresh live authority. Recovery appends no issuance event and returns only the
receipt projection. An ambiguous native dispatch never grants another
dispatch. Preserve the original verified result for settlement, or fail the
attempt and keep its staging private. Abort closes assembly and further slot
use. A new attempt follows the separate freeze and approval process.

The assembler uses a distinct authorized operation and an owner who claimed
none of this decision's slots. The exchange
requires the complete ordered set of exact committed receipts and staged
results before writing the sensitive access audit. Each subsequent slot
opening requires that committed audit, the same complete set and fresh
authority through commit. The private assembler receives the exact staged
CMS and receipt projection. The browser, ordinary worker, recipients and
administrators have no access to these private tables or commands. PDF
assembly and checks after insertion into the PDF follow in T261.

The disposable director suite uses two committed T259 decisions with a
separate seal approver and synthetic CMS observations. The issuer and
finalizer use distinct disposable logins and executors. The suite denies
issuance and receipt recovery from the finalizer, assembly from the issuer,
and proofs marked for the wrong workload. It exercises claim contention,
receipt recovery, substitutions, stale certificate selection,
session and commit expiry, complete assembly, and an aborted second slot.
SQL token measurement uses the same profile as the signing package.
Native CMS verification, runtime transport, live supervisor integration,
clock policy and deployment custody require their own qualification. This
migration adds no production grants, settings, dependencies or licence changes.
