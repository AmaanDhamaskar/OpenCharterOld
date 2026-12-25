# M3 independent security audit

The owner requested an additional independent review of the full milestone against [the non-negotiables](../../AGENTS.md#2-non-negotiables) and the [security checklist](../SECURITY.md#5-security-review-checklist-reviewer).

## Round 1

[Compared changes](https://github.com/AmaanDhamaskar/OpenCharterOld/compare/55222a84b26209a3b3bb8cc5b8c35833c054cf9f...4a85dc41520945d6b5c63288a0397359aec13208) · [Integrated checks](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/51824924112)

TASK: M3 Agent core milestone security audit  
VERDICT: REQUEST_CHANGES  
CHECKS RUN: GitHub Actions push run `51824924112` passed on `4a85dc41520945d6b5c63288a0397359aec13208`. The independent workspace rerun, job `160224531435`, passed frozen install, licence checks, lint, typecheck, unit tests, all 21 offline evaluations, database and RLS tests, browser tests, and concurrency tests. Secret scanning and investor validation also passed. [Workflow run](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/51824924112) · [Independent rerun](https://github.com/AmaanDhamaskar/OpenCharterOld/actions/runs/51824924112/job/160224531435)

BLOCKING:

1. `apps/web/lib/agent/transport.ts:152` and `packages/agent/src/models/transport/index.ts:115` send credentialed requests without checking whether native Node network diagnostics are active. With HTTP diagnostics enabled, Node can log the user bearer, private worker secret, or provider credential. The live-eval runner already checks both environment flags and active debug categories. Apply that protection to production Agent transports before dispatch, and add regression coverage using synthetic credentials and mocked transports. This is a failure of `SECURITY.md` §5 and `AGENTS.md` §2. [Web broker](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/4a85dc41520945d6b5c63288a0397359aec13208/apps/web/lib/agent/transport.ts#L152) · [Provider transport](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/4a85dc41520945d6b5c63288a0397359aec13208/packages/agent/src/models/transport/index.ts#L115) · [Live-eval guard](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/4a85dc41520945d6b5c63288a0397359aec13208/packages/agent/evals/live/run.ts#L33)

NON-BLOCKING: None.

SECURITY: Compared `55222a84b26209a3b3bb8cc5b8c35833c054cf9f` through `4a85dc41520945d6b5c63288a0397359aec13208` in 16 uncapped segments. Scanned all 137 task patches and inspected the integrated security paths and all 33 migrations. The 17 new company-scoped tables enable RLS and cover all four operations. The production closure test confirmed one effect and one durable receipt across two executions, with direct denials for pending, rejected, expired, revoked, and wrong-company calls. The Lumen fixture independently reconciled to 9,250,000 outstanding shares, and the browser check opened the exact posted citation. Tenant scope, boundary validation, fixed tool grants, hashed expiring tokens, shared encryption, dependency licensing, and the remaining non-negotiables passed review. Coverage used static inspection and hosted tests. Live providers and production gateway configuration were outside scope. Email, web, and MCP injection cases exercised the shared input boundary through fixtures. [Closure test](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/4a85dc41520945d6b5c63288a0397359aec13208/scripts/auth-browser-agent-exit.mts#L172) · [Citation test](https://github.com/AmaanDhamaskar/OpenCharterOld/blob/4a85dc41520945d6b5c63288a0397359aec13208/apps/web/e2e/walkthrough.equity.spec.ts#L234)

REQUIREMENTS: AG-1 met. AG-2 met for M3’s initial skills. AG-3 met for the Compliance and record-integrity sweeps. AG-4 met. AG-5 met. AG-6 met. AG-7 met for configured routing, overrides, and metering. AG-8 met for the M3 offline gate. AG-9 met for M3 run history and decision provenance.
