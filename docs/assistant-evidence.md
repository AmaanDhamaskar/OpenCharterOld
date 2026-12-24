# Assistant evidence on the web server

T41 calls `authorizeAssistantSelection` from
`apps/web/lib/agent/evidence/index.ts` after authenticating the interaction and
parsing its deliberate workspace and T39 command. Supply the command submitted
by the user, including the selected ledger revision, cutoff and typed question
where applicable. Supply a separate Compliance obligations selection of
`{ kind: "list", status? }` or
`{ kind: "exact", obligationId, revision, status }`. A closure command itself
pins the displayed open obligation revision and selected evidence version.
Keep the exact selection with the request across T82 registration and the
private transport. The question, selections, grant and bearer stay on the
server boundary.

Call the accepted selection's `register()` to invoke T82 with the original
verified session and exact grant. T82 checks both against live authority before
creating a run. Call `bindRegistration` on the accepted selection with T82's
exact registered request and original bearer.
It yields a callback for the [T79 projector](assistant-browser-stream.md).
Invoke it with the validated final result and projector signal. When it
returns true, run T82's final recheck with the same request and signal before
allowing T79 to release the final result. Bind the transport to that original
registration and keep both checks under the route cancellation signal.

The verifier checks the current company, verified actor, original bearer and
exact membership version before and after evidence reads. Ledger answers and
summaries are replayed for the pinned revision and inclusive cutoff. The
verifier checks the typed subject, share value, reporting basis and ordered
posting references. Vault answers, partial excerpts and summaries use the
existing authenticated audited review adapter and RLS catalog. The verifier
checks the current extractable head and title in the catalog before and after
the audited reads. The review request requires the worker to confirm the
version is current and ready before fetching evidence and again immediately
before decryption. Older workers reject this request. Human reviewers can
still read authorized historical versions. The exact page and UTF-16 spans
must match, including every confirmation or correction whose source is fully
contained in a returned excerpt. Pages of the same version must agree on the
complete proposal and decision lists and extraction metadata. Compliance
answers must match the explicit selection and current obligation facts.
Financing terms must match the offline simulator interpreter and still require
explicit confirmation.

A pending closure is checked through the original-proposer
[T114 RPC](agent-actions.md#confirm-a-pending-proposal-for-the-initiating-user).
Its action, effect, obligation revision, evidence IDs and microsecond timestamps must agree with
the committed, undecided receipt. The RPC checks the original session and
live grant, including proposal expiry and eligibility of the selected
obligation and evidence pair. None of these reads records a decision or
executes a proposal.

The verifier accepts no source link as a read target. The browser receives
only the typed T79 projection. Missing, changed and inaccessible evidence
withholds the final result. Unavailable upstream responses and timeouts
produce a fixed failure through T79. Each phase runs within ten seconds and
honors caller cancellation.

The verifier reuses the existing Supabase public settings and authenticated
web readers, including the configured Vault review transport. The web server
uses the original user bearer for these reads and T114.

Current-only reviews require the worker's
`AGENT_VAULT_COMMIT_ONLY_GATEWAY` to equal its `NEXT_PUBLIC_SUPABASE_URL`.
Verify durable audits through the actual service-role RPC gateway in an
isolated deployment before setting this value. Follow
[the T64 deployment and verification procedure](agent-vault-reader.md#deployment-and-verification)
for text, suggestions and decision receipts and for any gateway configuration
change. The worker checks each of those receipts for a rollback or conflicting
transaction preference before unwrapping any key. Missing verification or a
rejected receipt makes the current-only page unavailable. Human historical
reviews continue to use the authenticated review path.

There are no new settings, migrations or dependencies. The verifier uses
existing OpenCharter code under AGPL-3.0-or-later and Zod 4.6.7 under MIT.
Tests use fictional fixtures and require no live models.
