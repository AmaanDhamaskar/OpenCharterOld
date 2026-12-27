# Verify the director roster for a consent

The internal Node helper `checkDirectorRoster` compares one pending M4
Governance approval with current company records and one immutable signing
review. A match returns only `{ success: true }`. Failures return a fixed
code for the failed comparison. Keep the result inside the private signing
service. It contains no record IDs, dates, mailboxes or evidence references.

## Input projections

| Input | Resolve from |
| --- | --- |
| `asOf` | The service's trusted civil date for the operation in the applicable time zone. |
| `approval` | The pending approval's tenant, approval, subject and revision IDs, exactly two required director bindings, and the approved document IDs and version IDs. Each director binding contains the appointment ID, exact `updated_at` version and person ID. |
| `currentDirectors` | Exactly those two live appointment projections from the company record, each paired with the independently opened active director contact. Project `company_id`, `id`, `person_id`, `kind`, `updated_at`, `starts_on` and `ends_on` from each appointment. |
| `review` | The immutable review's approval identity, envelope ID and review revision ID, director assignments and exact document grant review. Each assignment binds the required appointment and person, the authoritative contact record, revision and evidence version, and the recipient assignment, delivery contact version and approved email. |
| `proposedAssignments` | The operation's tenant, envelope, review revision and mode, with exactly two proposed signer assignments. Each provides its assignment ID, delivery contact version, exact email and one-based `serialSlot`. Use `null` for parallel routing. |

Both live appointments must be director terms with `starts_on <= asOf`
and either no end date or `asOf <= ends_on`. Use canonical lowercase UUIDs
for the private projections. Preserve the exact UTC appointment version
text from the company record in both the approval and signing review.
A correction to an appointment, including a change to its recorded evidence,
can advance that version. Appointment comparison uses microsecond precision.
[Company record conventions](company-record.md#appointment-persistence)

Supply each live contact from `openDirectorContact` with the independently
resolved active identity, evidence revision and company key context.
Read the approved email and the address proposed for delivery only through
the authorized private metadata path. Open each delivery copy with the T15
company, envelope, review revision, mode, assignment, delivery resource and
purpose binding. The authoritative contact revision and the delivery contact
version identify separate records. An unchanged address in a replacement
authoritative contact still requires a fresh review. Ordinary key rotation
can preserve the binding when it re-encrypts the same contact revision.
[Authoritative contacts](signing-contacts.md) ·
[Private delivery metadata](decisions/0035-signing-metadata.md)

The grant review must pass plan, field placement and document grant
validation. Its reviewed document ID and version pairs must exactly match
the approved set. Array order is immaterial to the roster and document set
checks. The immutable plan specifies document and serial routing order.
Every planned signer must be one of the two reviewed director assignments.
Both modes retain their existing grant rules.
[Document grants](signing-grants.md)

## Private service responsibilities

- Derive the tenant and operation target from verified authority. Load the
  current approval and pinned immutable review, appointment and person
  bindings, contact heads, authorized source versions and delivery copies
  under the same locking protocol as their writers. Resolve the review
  identity and commitment from trusted state. Preserve the locks through the
  relevant state transition so concurrent changes cannot invalidate the
  comparison.
- Authorize sensitive reads and commit their scoped access audits before
  disclosure. Keep contact details and their source bindings out of public
  receipts, logs, shared sealed content and Agent inputs.
- Require a current administrator to record a separate send authorization
  for the exact review. Require each signer to verify their bound mailbox,
  consent to electronic signing and confirm their own signature. Mailbox
  verification demonstrates mailbox control. Corporate authority comes
  from the pending approval and current company records. Draft names,
  addresses and recipients supply neither form of authority.
- Recheck under lock before each effect, including send authorization,
  dispatch, credential issuance and verification, signing and closure.
  Check current source eligibility, grants, expiry and revocation for the
  effect as well. On a binding change, stop the pending action, retire
  stale credentials and require a new review and send decision. Closure
  also requires the two exact signature receipts and the applicable
  finalization evidence. [Signing lifecycle](signing.md#linked-governance-and-equity-records)

The synthetic test fixture pairs two distinct directors with versioned
contacts and two approved document versions. It exercises parallel and
serial ordering in both modes, including an inclusive one-day term. Negative
controls include a changed appointment, an officer, an unchanged address on
a replacement contact, a changed source, substituted assignments and swapped
mailboxes.

The helper adds a comparison inside the signing package. Persistence,
locking, auditing, delivery, signatures and closure belong to the private
service. Use the existing company key configuration and the existing
MIT-licensed Zod dependency. The helper and tests are AGPL-3.0-or-later.
No dependencies or settings were added.
