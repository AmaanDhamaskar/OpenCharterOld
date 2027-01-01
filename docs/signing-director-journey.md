# Two directors sign a pending Governance consent

The isolated director journey uses two fictional current appointments and one
pending Governance consent. The T55 requirements and T65 source versions resolve
to a T66 commitment. T56 joins the approval to the exact two signer assignments
and the two standard T71 slots. Their original and normalized PDFs are protected
under the fixture envelope key. The private fixture reads and verifies the T79
review independently of the inputs used to write it.

The T95 initiator uses an exact administrator membership. The fixture verifies
the selected review, administrator grant, decision and linked T10 event before
using the two derived invitation intents. T117 opens both authoritative contacts
and both separately protected delivery copies with the exact scoped keys. It
checks the appointment, source, approval and assignment bindings and denies
mismatched directors, crossed assignments and swapped delivery mailboxes.

Each director receives a separate invitation and code. The existing worker
contracts exercise committed redemption and code verification, committed
disclosure, two checked T257 preview transfers, electronic consent and standard
signature confirmation. Each preview reopens the exact encrypted original and
normalized PDF from the review and checks both PostgreSQL commits and the audit
entry. The approval stays pending through both committed receipts. The second
invitation requires the first signature's committed T231 prefix.

Separate synthetic tenants replace a director's current contact before dispatch,
after invitation handoff and after code issuance. Even a replacement with the
same mailbox denies the original request. The fixture compares committed journal
and receipt counts across each denial. After code issuance it also compares
verification admissions, preparations, finishes, receipts and challenge state.
A separate case tests a crossed challenge and replay of the original
verification and signature. The complete journal is
independently checked against the original review and both consent and signature
pairs. The fixture validates the actual committed encrypted submissions through
T218 on separately reopened copies of the same encrypted renditions. It
releases that drawing owner when validation ends.

The test runner uses the checksum-pinned, network-free disposable PostgreSQL
harness and its T266 login and execute-only profile for the guest receipt
exchanges. The disposable role profile recognizes the fixture's reserved
synthetic tenant namespace. After preparing the repo's pinned race image, run
the suite from the workspace root.

```sh
bash scripts/db/agent_run_authority_race.sh --signing-invitation-claims
```

Two hosted reruns of the combined invitation-claims suite reached the previous
six-minute step limit after
[6m05s](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53168259162/job/164653120872)
and [6m07s](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/53168259162/job/164658366723).
Both skipped the subsequent database, browser, and race checks. The combined
`--signing-invitation-claims` step in
[`verify.yml`](../.github/workflows/verify.yml) has a nine-minute limit within
the 35-minute workspace job.

The director process has a 95-second limit. It uses Node 24 and the workspace's
frozen dependencies. It generates test keys and credentials in memory and uses
fixed diagnostics. The fixture seeds the verified record inputs. It simulates
the administrator and director interactions, local key custody, code handoff,
provider acceptance, pixels and display observations, and the PostgreSQL wire
idle observation. The code handoff samples the real first-code worker in memory. Source version coordinates are real database rows. The local
source reader supplies synthetic Vault observations for the exact test PDFs.
Production transport and provider qualification remain separate.

Later isolated finalization can call `withCommittedDirectorJourney` from
`packages/signing/src/guest-redemption/isolated-exchange.ts`. Its callback borrows
the committed case's scope, journal and T218 inputs, including the exact protected
submissions and original draw-ready normalized set, in the same process. The
callback receives one available T218 drawing claim. The fixture revokes that
owner when the callback exits and clears the private key and artifact copies
during teardown. The isolated regression creates a drawing job for both slots
inside the callback, checks that a second claim fails, and checks that the owner
is revoked and the key cleared after teardown. The fixture rejects overlapping
calls in the same process before opening another database session. Guest signing
settings retain their prior values or absence when the callback runs and after
the fixture exits. It adds no dependencies or licences.
