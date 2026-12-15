# Disposable Equity browser checks

Run the standard authenticated browser suite against the production Next.js build, the real
private worker listener and a fresh local Supabase project. Use a checkout without production
dotenv files in `apps/web`, Linux Docker Engine 28 or later, and the pinned Playwright Chromium.
To run just the transport smoke test, use:

```sh
pnpm test:e2e:auth worker.equity.spec.ts
```

The hosted `verify` workflow runs `pnpm test:e2e`, which runs `pnpm test:e2e:auth`. For T28 and
later tasks, add files named `*.equity.spec.ts` under `apps/web/e2e` and use the existing disposable
Auth fixtures for fictional companies and users. The tests can get the private loopback origin
from `authBrowserSettings().worker` in Node. Use the web app for browser interactions and keep any
direct worker requests and their responses in the test process. Assert statuses or comparisons
against expected values so a failure never prints request headers, credentials or private responses.
For storage operations, verify durable effects with a separate read after the worker request.

## Runtime and isolation

The launcher checks the local Docker socket, reserves the web and worker ports, and verifies the
disposable project's published loopback ports, email confirmation and gateway log suppression.
It gives the Supabase CLI a fresh JWT secret through `SUPABASE_AUTH_JWT_SECRET` for this project's
lifetime and checks that project status reports the expected API origin and signing secret.
The worker alone receives the matching `SUPABASE_SERVICE_ROLE_KEY` among the application and test
processes. The launcher enables the posting handlers in that worker. The web and worker share the disposable public API configuration. The web runtime
uses `VAULT_WORKER_ORIGIN=http://127.0.0.1:3401` for the private transport.

Only the disposable test project enables anonymous Auth sign-in so the posting suite
can verify that an anonymous account with an otherwise eligible grant receives no
ledger access and cannot execute a posting.

The smoke test checks that the private Equity listener responds with HTTP 401 for a POST without a
bearer, rejects a malformed command when configured, and keeps both production processes healthy.
The launcher provides the worker a disposable vault master key for the
[holder download fixture](holder-access.md#my-holdings). The default run skips document sandbox
checks, Office setup and extraction polling. Use the existing
[vault browser options](vault-browser-testing.md) when a test needs those features. Those modes still include the Equity specs and add their own vault
specs. The launcher disables Playwright traces, screenshots, videos and browser downloads, discards
application output, checks the existing callback and gateway log safeguards and cleans up the
processes and disposable Supabase resources on cancellation or completion.

This suite reuses Node.js 24 (MIT), Playwright 1.65.1 (Apache-2.0), Next.js 16.4.6 (MIT),
Supabase CLI 3.5.0 (MIT) and Zod 4.6.7 (MIT). It adds no dependencies.
