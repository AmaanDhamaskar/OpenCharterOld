# Sign-out from Agent and financing pages

Signing out from the company inbox, Agent run history, workspace findings and
their source pages, Compliance proposals, or the Agent-capable financing
question uses the verified Agent Supabase transport. The protected form posts
to `/api/auth/sign-out`, which skips page Auth preflight so the handler can clear
cookies when Auth is unavailable. The endpoint checks the browser's Origin and
the public Host against `APP_URL`. Keep that Host on reverse proxies.
Ordinary workspace pages and users without a workspace submit the sign-out
server action after the proxy runs. The action uses ordinary Auth only when the
proxy classifies the POST as ordinary. This keeps supported local Auth origins
such as `http://localhost` usable. The dedicated POST defaults to verified Auth
regardless of an ordinary or missing referrer.

A financing question uses the standalone verified callback when server
configuration selects offline-only mode and the native form submission came
from that same-origin document. Other submissions use the verified Agent
transport. Set
`WEB_FINANCING_QUESTION_OFFLINE_ONLY=1` or leave `VAULT_WORKER_ORIGIN` unset to
enable that mode. The standalone callback uses verified connections without
requiring procfs. See the
[verified Supabase transport](agent-https.md#offline-only-financing) for its
startup diagnostics limits and supported origins.

The sign-out handler applies the Agent run's ten-second monotonic deadline to
remote Auth work, including token refresh and local-scope logout. It checks
the deadline around asynchronous work and checks transport safety at dispatch.
The verified callbacks keep their existing request restrictions. The handler
supplies an empty JSON object for the pinned SDK's bodyless local-scope logout
request so that it satisfies the verified POST contract.

The handler expires this browser's Supabase session cookies and clears its
pending invitation before redirecting to sign-in. Refreshed credentials stay
inside the sign-out client. If remote Auth is unavailable, unsafe, or too slow,
the browser still signs out locally. The redirect confirms only the local
sign-out. Supabase may still accept a refresh token that it could not revoke,
and an issued access token can remain valid until it expires. The isolated
browser harness also submits to a production Next.js process with a synthetic
loopback gateway to check the redirect and both cookie expiries after refusal
and timeout.

The implementation uses the existing MIT-licensed Supabase SDK and SSR
packages and adds no dependencies. OpenCharter's code and documentation are
licensed under AGPL-3.0-or-later.
