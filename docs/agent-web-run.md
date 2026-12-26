# Interactive run registration on the web server

The broker calls `authorizeAssistantSelection(input, signal)` and then calls `register()` on the
accepted selection. That method invokes `registerInteractiveAgentRun` with the verified workspace,
command, original session and exact grant. For example, closure commands carry the exact obligation
revision and document version the user selected. [Selection verification](assistant-evidence.md)

Before creating a run, the adapter verifies the live interactive session and derives the live T02
grant for the accepted workspace and command. Both must match the authority used to verify the
selection. The membership version keeps six fractional digits through the Supabase Data API and
the T39 request.

Each registration generates a fresh request ID. T07 creates the run and gives it a database run ID.
If the reply is lost in transit, the adapter checks the original bearer and grant again, then tries
the same registration once within the ten-second operation deadline. A separate T07 lookup with the
original verified bearer checks that the run exists. An exact replay confirms the request-to-run
mapping, since the lookup receipt omits the request ID. The receipts must agree on the exact run and
creation time, and the run must still be active. Rollback, malformed receipts, expired authority and
cancellation deny dispatch. T77 independently checks original session ownership on the worker.
[Interactive run authority](agent-run-authority.md) · [Worker invocations](agent-invocations.md)

The registration returns the validated T39 `request`, the access token expiry in milliseconds
(`expiresAt`), and `getBearer()` for the broker's authenticated transport. The credential stays
in server memory. The broker should carry the same request and cancellation signal through dispatch
and stream verification.

Before releasing data, T41 calls `recheck(request, signal)` using the exact T39 request sent to the
worker. It resolves only after confirming the same company, actor, bearer, grant and run under a
fresh bounded check. A succeeded run qualifies. A running closure proposal also qualifies for
the durable human checkpoint, whose result and resource access the broker must verify independently.
The recheck rejects changed selections or bindings, failed or cancelled runs, and lost authority.

This adapter uses the existing Supabase URL and public key configuration and the verified
interactive bearer. Requests are uncached and receipts are bounded. Errors contain only fixed
codes. There are no new settings or dependencies. The code uses the repository's AGPL-3.0-or-later
licence.
