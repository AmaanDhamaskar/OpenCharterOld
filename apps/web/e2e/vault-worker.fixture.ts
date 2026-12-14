import { z } from "zod";
import { authBrowserSettings } from "./auth-environment";
import type { AuthFixtureUser } from "./auth.fixture";

async function passwordSession(
  api: string,
  anonKey: string,
  user: AuthFixtureUser,
) {
  try {
    const response = await fetch(`${api}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, password: user.password }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) {
      const session = z
        .object({ access_token: z.string().min(1) })
        .safeParse(await response.json());
      if (session.success) return session.data.access_token;
    } else {
      await response.body?.cancel();
    }
  } catch {
    // Auth errors may include credentials or links. Use a fixed diagnostic.
  }
  throw new Error(
    "Could not obtain a disposable password session for the worker probe.",
  );
}

export async function openFixtureWorker(user: AuthFixtureUser) {
  const { api, anonKey, worker } = authBrowserSettings();
  if (!worker)
    throw new Error("The disposable vault worker was not provisioned.");
  const token = await passwordSession(api, anonKey, user);
  return async (
    companyId: string,
    operation: "upload" | "review",
    payload: object,
    withBearer = true,
  ) => {
    try {
      return await fetch(`${worker}/vault`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(withBearer ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          companyId,
          userId: user.id,
          operation,
          payload,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new Error("The disposable worker request failed.");
    }
  };
}
