import "next/dist/server/node-environment-baseline";
import { EventEmitter } from "node:events";
import { IncomingMessage, request, type ClientRequest } from "node:http";
import { Socket } from "node:net";
import {
  workAsyncStorage,
  type WorkStore,
} from "next/dist/server/app-render/work-async-storage.external";
import { workUnitAsyncStorage } from "next/dist/server/app-render/work-unit-async-storage.external";
import { createRequestStore } from "next/dist/server/async-storage/request-store";
import { defaultConfig } from "next/dist/server/config-shared";
import { IncrementalCache } from "next/dist/server/lib/incremental-cache";
import { patchFetch } from "next/dist/server/lib/patch-fetch";
import { NEXT_PATCH_SYMBOL } from "next/dist/server/lib/patch-fetch-symbol";
import type { CachedFetchData } from "next/dist/server/response-cache";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import nextConfig from "../../next.config";
import { vaultDownload } from "./index";

vi.mock("server-only", () => ({}));
vi.mock("node:http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:http")>()),
  request: vi.fn(),
}));

const userId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const authPath = "/auth/v1/user";
const companyPath = "/rest/v1/rpc/get_default_company_id";
const membershipPath = "/rest/v1/memberships";

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  { revokedPath: authPath, code: "unauthenticated", paths: [authPath] },
  {
    revokedPath: companyPath,
    code: "forbidden",
    paths: [authPath, authPath, companyPath],
  },
  {
    revokedPath: membershipPath,
    code: "forbidden",
    paths: [authPath, authPath, companyPath, membershipPath],
  },
] as const)(
  "denies revoked access after an HMR refresh of $revokedPath",
  async ({ revokedPath, code, paths }) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic-publishable-key");
    vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1");

    const expiry = Math.floor(Date.now() / 1000) + 600;
    const claims = Buffer.from(
      JSON.stringify({ sub: userId, exp: expiry }),
    ).toString("base64url");
    const session = Buffer.from(
      JSON.stringify({
        access_token: `synthetic.${claims}.test`,
        refresh_token: "synthetic-refresh",
        expires_at: expiry,
        user: { id: userId },
      }),
    ).toString("base64url");
    const headers = new Headers({
      cookie: `sb-fixture-auth-token=base64-${session}`,
    });
    const fixture = {
      [authPath]: { id: userId },
      [companyPath]: companyId,
      [membershipPath]: [
        {
          company_id: companyId,
          role: "member",
          workspace_scopes: ["record"],
          companies: { name: "Fictional company" },
        },
      ],
    };
    const revoked = {
      [authPath]: Response.json({ code: "bad_jwt" }, { status: 401 }),
      [companyPath]: Response.json(null),
      [membershipPath]: Response.json([]),
    };
    let accessRevoked = false;
    const reads: string[] = [];
    const upstream = vi.fn<typeof fetch>(async (input) => {
      const path = new URL(input instanceof Request ? input.url : input)
        .pathname;
      reads.push(path);
      if (accessRevoked && path === revokedPath) return revoked[revokedPath];
      if (!(path in fixture)) throw new Error("Unexpected Supabase request");
      return Response.json(fixture[path as keyof typeof fixture]);
    });
    vi.stubGlobal("fetch", upstream);
    vi.stubGlobal(NEXT_PATCH_SYMBOL, false);
    patchFetch({ workAsyncStorage, workUnitAsyncStorage });

    const worker = vi.mocked(request);
    worker.mockImplementation((_url, _options, callback) => {
      const response = new IncomingMessage(new Socket());
      response.statusCode = 200;
      response.headers = {
        "cache-control": "no-store",
        "content-type": "application/octet-stream",
      };
      response.push(Buffer.of(42));
      response.push(null);
      return Object.assign(new EventEmitter(), {
        end: () => callback?.(response),
      }) as unknown as ClientRequest;
    });

    const hmrCache = new Map<string, CachedFetchData>();
    const hmrCacheEnabled =
      nextConfig.experimental?.serverComponentsHmrCache ??
      defaultConfig.experimental.serverComponentsHmrCache;
    const preview = {
      previewModeId: "fixture",
      previewModeSigningKey: "fixture",
      previewModeEncryptionKey: "fixture",
    };
    const incrementalCache = new IncrementalCache({
      dev: true,
      requestHeaders: {},
      previewProps: preview,
      prerenderManifest: {
        version: 4,
        routes: {},
        dynamicRoutes: {},
        notFoundRoutes: [],
        preview,
      },
    });

    async function download(isHmrRefresh: boolean) {
      const workStore = {
        page: "/vault/page",
        route: "/vault",
        incrementalCache,
      } as WorkStore;
      const requestStore = createRequestStore({
        phase: "action",
        headers,
        onUpdateCookies: undefined,
        url: { pathname: "/vault" },
        rootParams: {},
        implicitTags: { tags: [], expirationsByCacheKind: new Map() },
        resumeDataCache: null,
        previewProps: preview,
        isHmrRefresh,
        serverComponentsHmrCache: hmrCacheEnabled ? hmrCache : undefined,
        hmrRefreshHash: undefined,
        stagedFallbackParams: null,
      });
      try {
        return await workAsyncStorage.run(workStore, () =>
          workUnitAsyncStorage.run(requestStore, () =>
            vaultDownload({}, z.strictObject({})),
          ),
        );
      } finally {
        await Promise.all(Object.values(workStore.pendingRevalidates ?? {}));
      }
    }

    await expect(download(false)).resolves.toEqual(Uint8Array.of(42));
    accessRevoked = true;
    await expect(download(true)).rejects.toMatchObject({ code });

    expect(worker).toHaveBeenCalledOnce();
    expect(hmrCache.size).toBe(0);
    expect(reads).toEqual([
      authPath,
      authPath,
      companyPath,
      membershipPath,
      ...paths,
    ]);
    for (const [, options] of upstream.mock.calls) {
      expect(options).toMatchObject({
        cache: "no-store",
        signal: expect.any(AbortSignal),
      });
    }
  },
);
