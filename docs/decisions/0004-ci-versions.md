# 0004 Continuous verification toolchain

| Field | Value |
| --- | --- |
| Status | implemented |
| Date | 2026-12-01 |

GitHub Actions runs on Ubuntu 24.04 with the following versions. Workflow action references
use the full commit SHA for the named release.

| Tool | Version | Official release |
| --- | --- | --- |
| Node.js | 24.23.0 | [Node.js 24 LTS](https://nodejs.org/dist/v24.23.0/) |
| Python | 3.12.16 | [Python runtime builds](https://github.com/actions/python-versions) |
| pnpm | `packageManager` in `package.json` | [pnpm releases](https://github.com/pnpm/pnpm/releases) |
| Checkout action | 7.0.1 | [actions/checkout](https://github.com/actions/checkout/releases/tag/v7.0.1) |
| Node setup action | 7.1.0 | [actions/setup-node](https://github.com/actions/setup-node/releases/tag/v7.1.0) |
| Python setup action | 7.1.0 | [actions/setup-python](https://github.com/actions/setup-python/releases/tag/v7.1.0) |
| pnpm setup action | 6.1.1 | [pnpm/action-setup](https://github.com/pnpm/action-setup/releases/tag/v6.1.1) |
| Gitleaks | 8.30.1, Linux x86-64 | [Release and checksums](https://github.com/gitleaks/gitleaks/releases/tag/v8.30.1) |

Supabase and Playwright follow the workspace lockfile. The investor job locks the Python wheels
in `.github/ci/investor-requirements.txt` and verifies their hashes. Gitleaks runs only in CI and
uses its bundled rules. The [verification guide](../CI.md) documents how to run the gates locally.
