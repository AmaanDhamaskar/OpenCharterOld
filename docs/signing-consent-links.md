# Governance consent review links

The private `governance_consent_review_links` table binds a
[T52 approval revision](signing-consent-storage.md) to one exact
company, envelope and immutable signing review. Its two positions follow the
[T55 declaration](signing-consent-requirements.md), independent of serial
signing order. Each position selects a required person and, through the
declaration, their exact approved appointment ID and version. Company-qualified
foreign keys pin that person's active T51 contact record, revision and evidence
version and the T09 signer assignment and separate delivery contact version.
Only one immutable binding can occupy a review. Viewer-only envelopes cannot
satisfy the signing-purpose key.

Append the pair together after persisting the review's full immutable resources
and selecting it as current on the envelope. The private insert trigger checks
the exact pending approval, the author's and reviewer's live administrator
grants, both approved appointment versions, the latest active contacts, the
complete recipient set and the exact T65 document pairs. Serial reviews must
use slots 1 and 2. Parallel reviews use null slots. The review mode must match
the source mode. The source comparison is an exact set comparison and the
signing review retains the document order.

A replacement uses a fresh immutable review and a new link with independently
resolved contacts and delivery copies. A withdrawal or supersession makes
the old link unavailable for signing. History survives, including the exact
contact binding used at the time. The envelope keeps one consent subject and
records the highest retired review number. Replacing or clearing the selected
review retires it immediately, including when its successor has no link yet.
Declining, revoking or expiring a selection also retires it. A completed review
can still supply the structural projection for closure while the envelope
remains completed. Leaving that state retires the selection.

The current review must have a higher number than every retired selection.
Restoring a retired pointer cannot make a historical link current or block
linking a replacement envelope. Retire an existing current link before linking
another envelope to the same pending approval revision. A reviewed, sent or
completed envelope can supply the structural projection. The requested effect
determines which of those states is valid.

## Private transaction and signing checks

1. Start a Read Committed transaction. Derive the company, approval and review
   from trusted identities and an exact recorded decision. Acquire the
   [T51 company lock](signing-contact-history.md#transaction-contract-for-the-signing-service)
   with `SELECT ... FOR UPDATE` first. Read identities in fresh statements
   after lock acquisition. Lock every applicable live membership with
   `FOR SHARE OF m` in membership ID order, including the approval author,
   reviewer, caller and applicable send authorizer. Recheck company, user,
   exact grant ID, full `updated_at` version, role and workspace scopes in
   fresh statements after acquiring the locks. A grant version change matters
   even when role and scopes are identical. Hold the locks through the
   protected operation and audit commit. Retry contention with fresh checks.
2. Resolve the exact approval revision, declaration and complete T65 sources.
   Recompute and verify the private approval commitment with
   [T66](tasks/M4/M4-T66-consent-revision-commitment.md) from independent
   authoritative inputs. Verify the envelope's reviewed commitment and exact
   approval and subject identity against the recorded review decision. Check
   current permissions and eligibility of each approved Vault version or
   sealed upload and authenticated ciphertext artifact. Use the exact approved
   versions and reject privileged guest sources.
3. Resolve the current director appointments from the company Record and the
   contact heads independently in the same transaction. Preserve exact UTC
   microsecond appointment versions. Use the trusted civil date in the
   applicable time zone and the inclusive term bounds. Open each authorized
   active mailbox in its [T26 contact context](signing-contacts.md) and the
   separate delivery copy in the
   [T15 context](decisions/0035-signing-metadata.md) for that exact tenant,
   envelope, review, mode, assignment, resource and purpose. Validate the
   independently established contact, evidence and two distinct mailboxes.
   Match the exact approved spelling, including case, to each delivery copy.
   Commit scoped sensitive-access audits before disclosure.
4. Use the [T27 roster comparison](signing-roster.md) with the independently
   resolved pending approval and authorities, immutable reviewed signer
   assignments and the operation's actual delivery assignments. Run the full
   [T16 grant check](signing-grants.md) on the plan, ordered documents, fields,
   placements, grants and recipients. Verify live source and workspace access
   and the precise access permitted for the requested action. For sealed
   mode require both directors' preview and download access on every
   document. The private SQL lookup checks identity and completeness of the
   stored bindings. T27 and T16 additionally verify authority, mailbox
   matching, field placement and the complete reviewed grant contract.
5. Repeat these checks before every effect, including send authorization and
   dispatch, credential issuance and verification, guest access, consent,
   signatures, finalization and closure. Independently verify the exact
   human send decision, its applicable live grant, the requested lifecycle
   stage, expiration and revocation state, and the required signer
   confirmations or receipts. Historical links may support an authorized
   audit. Signing always requires the fresh checks above. Retire stale
   credentials after a binding change and require a new review and decision
   before continuing.

`opencharter_private.current_governance_consent_review_link` returns the exact
structural row or no rows. It takes the company lock and rechecks the stored
author and reviewer grant versions under share locks as a backstop for private
callers. It also locks the current envelope and review so the whole-set read
can observe any previously committed resource inserts and the result remains
stable through the transaction. All service writers use the same company lock.
The lookup, triggers and private table are inaccessible to browsers and the
shared worker role. The migration adds no settings, dependencies or signing
effects. The existing AGPL-3.0-or-later licence applies.
