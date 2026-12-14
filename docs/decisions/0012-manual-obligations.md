# 0012 Manual obligations and evidence

Accepted on 2026-12-13 by the orchestrator for M1.

## Authority

Use the Compliance workspace for obligations. Check current company membership and Compliance access on each read and write. The admin, a member assigned Compliance and a finance operator assigned Compliance can track duties manually. A Record link to Compliance appears only if the caller has access. Keep membership visibility unchanged. An admin may choose an eligible owner from the same company. Other users can assign themselves and preserve the existing eligible owner without a general membership lookup. Prevent guessing other users’ eligibility through unauthorized assignment. Check owner eligibility on assignment. Preserve historical identifiers on revocation, without preventing an admin from reassigning outstanding work.

A manual save or close is a direct action by the verified user. Store the actor in the event. M1 has no agent operation to change or close an obligation. M3 and later must use the approved action path with a fresh authority check for every effectful tool. No operation files, sends or creates a calendar event.

## Dates and sources

Track a due date as a civil date, separate from the UTC instant of each edit. A recurring duty records the cadence and the due date of the tracked occurrence. Keep completed occurrences and their evidence. [M6 Compliance](../ROADMAP.md#m6-compliance) supplies the rule engine and generates subsequent occurrences. M1 users can enter another occurrence directly. Record the user-supplied rule reference, source citation and last-reviewed date for display, and identify the source as manually entered. Use plain text and do not fetch a citation. Avoid presenting user-entered rules as verified guidance.

## Evidence and links

Close only with an exact version of a nonprivileged Compliance document in the same company. This matches the existing event visibility boundary. Check both resources together and retain the immutable source reference in history. Do not use Legal or Record documents as Compliance evidence or copy their metadata across scopes. A later head version does not replace evidence already attached. Original content reads still use the audited worker path. Manual tracking permits no overwrite of a completed occurrence or its evidence.

Use typed links to authoritative records with tenant-qualified references, following [decision 0007](0007-record-vault.md). Introduce transaction, approval and signing links with the respective authoritative tables. Avoid free-form references to objects that cannot yet be verified.
