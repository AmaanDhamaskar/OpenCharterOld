import { expect, test } from "@playwright/test";
import { authBrowserSettings } from "./auth-environment";

async function probeStatus(url: string, init: RequestInit) {
  try {
    const response = await fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    await response.body?.cancel();
    return response.status;
  } catch {
    throw new Error("A disposable Equity transport probe could not complete.");
  }
}

test("private Equity worker rejects unauthenticated requests and both servers stay healthy", async ({
  baseURL,
}) => {
  if (!baseURL) throw new Error("The disposable web origin is unavailable.");
  const { worker } = authBrowserSettings();
  const equity = `${worker}/equity`;
  const command = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  };
  expect(await probeStatus(equity, command), "missing bearer").toBe(401);
  // Body validation requires a configured authorizer.
  expect(
    await probeStatus(equity, {
      ...command,
      headers: { ...command.headers, Authorization: "Bearer synthetic-probe" },
    }),
    "configured worker rejects a malformed command",
  ).toBe(400);

  const head = { method: "HEAD" };
  const workerHealth = await probeStatus(`${worker}/health`, head);
  const webHealth = await probeStatus(`${baseURL}/api/health`, head);
  expect(workerHealth, "worker health").toBe(200);
  expect(webHealth, "web health").toBe(200);
});
