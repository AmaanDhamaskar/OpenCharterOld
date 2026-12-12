# 0002 Foundation toolchain versions

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-01 |
| Decided by | orchestrator |

## Context

M0 establishes a reproducible workspace for Next.js and the Node worker. The Supabase client and
agent libraries have designated versions for the tasks that introduce them.

## Decision

| Dependency | Version | Official sources |
| --- | --- | --- |
| Node.js | 24 LTS | [Release schedule](https://nodejs.org/en/about/previous-releases), [TypeScript support](https://nodejs.org/api/typescript.html) |
| pnpm | 12.25.1 | [Release](https://github.com/pnpm/pnpm/releases/tag/v12.25.1), [Workspace settings](https://pnpm.io/settings) |
| Next.js | 16.4.6 | [Release](https://github.com/vercel/next.js/releases/tag/v16.4.6), [App Router](https://nextjs.org/docs/app) |
| Supabase CLI | 3.5.0 | [Package](https://www.npmjs.com/package/supabase/v/3.5.0), [Local development](https://supabase.com/docs/guides/local-development/cli/getting-started) |
| Supabase JavaScript | 2.120.0 | [Package](https://www.npmjs.com/package/@supabase/supabase-js/v/2.120.0), [JavaScript reference](https://supabase.com/docs/reference/javascript/introduction) |
| LangChain | 1.6.9 | [Package](https://www.npmjs.com/package/langchain/v/1.6.9), [JavaScript installation](https://docs.langchain.com/oss/javascript/langchain/install) |
| LangGraph | 1.7.6 | [Package](https://www.npmjs.com/package/@langchain/langgraph/v/1.7.6), [JavaScript quickstart](https://docs.langchain.com/oss/javascript/langgraph/quickstart) |

Next.js uses React 19.3.1. The tooling pins Turborepo 2.11.13, Prettier 3.10.1, Vitest 5.1.2 and
Playwright 1.65.1. TypeScript 6.0.3 retains the JavaScript compiler API used by the Next.js and
TypeScript ESLint integrations. TypeScript ESLint 8.74.0 declares support for TypeScript versions
below 6.1. The workspace uses ESLint 10.16.0 with the official Next
Core Web Vitals and React Hooks rules. The Node type definitions follow the Node 24 runtime line.

## Consequences

The workspace uses a frozen lockfile in verification. The Supabase CLI release and its
platform-specific binaries shipped within pnpm's minimum release age window. The workspace records
version-specific exceptions for those packages. Supabase JavaScript, LangChain and LangGraph will
be installed where they are first used.

Workspace commands set the documented opt-outs for [Next.js](https://nextjs.org/telemetry),
[Turborepo](https://turborepo.dev/docs/telemetry) and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started#telemetry).
Next.js also uses the repository’s existing agent instructions and disables automatic advisory checks
during development.

Resolved dependencies include libvips from Sharp (LGPL-3.0-or-later), Lightning CSS and axe-core
(MPL-2.0), caniuse-lite (CC BY 4.0), the language subtag registry (CC0-1.0), minimatch and
nonrecursive-glob-match (BlueOak-1.0.0), and argparse (Python-2.0).
