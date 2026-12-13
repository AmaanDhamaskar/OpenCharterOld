# Health smoke tests

The default Playwright configuration starts Next.js on loopback port 3400 and the worker on
loopback port 3401. It checks both liveness endpoints, the signed-out sign-in redirect and the
worker's denial of a vault request when Auth is unavailable. The smoke stage needs no Supabase
project or deployment credentials.

The Playwright command clears inherited settings before launching Node. The launcher supplies
only basic runtime settings, telemetry controls and fixed smoke settings to each server. Next.js
uses a temporary project under the workspace's `.next` directory with the app's runtime source
and installed dependencies. Deployment dotenv files stay outside that project, including when
Next.js watches for changes. The launcher runs the worker entry point directly with Node, bypassing
the development command that loads root `.env.local`. The worker has no Supabase, model, SMTP,
converter or company configuration, so vault authorization and background processing stay disabled.

The launcher checks that both loopback ports are free before starting either server. Playwright
waits for a fixed message from the launcher after both owned servers report readiness and the
cold Next.js project compiles the smoke navigation routes. The launcher discards raw server
output, disables Next.js development trace recording and uploads, and stops
its process groups on startup failure, completion, `SIGTERM` or `SIGINT`. If a child does not exit
during the shutdown grace period, the launcher kills its group and removes the temporary project.
The launcher also cleans up when Playwright's command pipe closes unexpectedly. An occupied port
causes startup to fail and leaves the listener alone.

Run the unit regressions for environment isolation, occupied ports, startup failure and interruption
with the following command.

```sh
pnpm exec vitest run scripts/health-browser-process.test.ts
```

Install Chromium with `pnpm exec playwright install chromium`. From the repository root, run the
smoke stage twice, then run the existing Auth and UI stages. The second smoke run checks that both
fixed ports can be reserved again. The Auth stage requires Docker and starts its own disposable
Supabase project with a production web build.

```sh
pnpm exec playwright test --workers=1 --timeout=90000 &&
pnpm exec playwright test --workers=1 --timeout=90000 &&
pnpm test:e2e:auth --workers=1 --timeout=90000 &&
pnpm --filter @opencharter/ui test:e2e --workers=1 --timeout=90000
```

The launcher uses the existing Node.js 24 runtime, Playwright 1.65.1 (Apache-2.0) and Next.js
16.4.6 (MIT). The smoke launcher and its tests are licensed under AGPL-3.0-or-later.
