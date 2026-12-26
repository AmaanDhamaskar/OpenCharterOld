import { once } from "node:events";
import { createServer, type Server } from "node:http";

const sessionCookie = "sb-127-auth-token";
const invitationCookie = "opencharter-invitation";

function fixtureSession() {
  const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
  const id = "00000000-0000-4000-8000-000000000001";
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const accessToken = [
    encode({ alg: "HS256" }),
    encode({ exp: expiresAt, sub: id, role: "authenticated" }),
    "fixture",
  ].join(".");
  const session = {
    access_token: accessToken,
    refresh_token: "fixture-sign-out-refresh",
    expires_at: expiresAt,
    expires_in: 3_600,
    token_type: "bearer",
    user: { id, is_anonymous: false },
  };
  return { accessToken, cookieValue: "base64-" + encode(session) };
}

function expiredCookie(header: string, name: string) {
  const [value, ...attributes] = header.split(/;\s*/u);
  return (
    value === `${name}=` &&
    attributes.includes("Path=/") &&
    (attributes.includes("Max-Age=0") ||
      attributes.some(
        (part) => part.startsWith("Expires=") && Date.parse(part.slice(8)) <= 0,
      ))
  );
}

function closeGateway(gateway: Server) {
  return new Promise<void>((resolve) => {
    gateway.close(() => resolve());
    gateway.closeAllConnections();
  });
}

export async function verifySignOutHttp(
  webUrl: string,
  signal: AbortSignal,
  withWeb: (api: string, check: () => Promise<void>) => Promise<void>,
) {
  const { accessToken, cookieValue } = fixtureSession();
  let receivedLogout = false;
  const gateway = createServer((request) => {
    receivedLogout =
      request.method === "POST" &&
      request.url === "/auth/v1/logout?scope=local" &&
      request.headers["accept-encoding"] === "identity" &&
      request.headers.authorization === `Bearer ${accessToken}`;
    request.resume();
    // Leave Auth pending until the web request reaches its own deadline.
  });

  try {
    gateway.listen(0, "127.0.0.1");
    await once(gateway, "listening");
    const address = gateway.address();
    if (!address || typeof address === "string") throw new Error();
    await withWeb(`http://127.0.0.1:${address.port}`, async () => {
      async function expiresBothCookies() {
        const response = await fetch(new URL("/api/auth/sign-out", webUrl), {
          method: "POST",
          redirect: "manual",
          signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
          body: new URLSearchParams(),
          headers: {
            Origin: webUrl,
            Referer: new URL("/inbox", webUrl).href,
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Dest": "document",
            Cookie: [
              `${sessionCookie}=${cookieValue}`,
              `${invitationCookie}=${"a".repeat(64)}`,
              "unrelated-cookie=fixture",
            ].join("; "),
          },
        });
        await response.body?.cancel();
        const cookies = response.headers.getSetCookie();
        return (
          response.status === 303 &&
          response.headers.get("Location") ===
            new URL("/sign-in", webUrl).href &&
          cookies.length === 2 &&
          cookies.some((header) => expiredCookie(header, sessionCookie)) &&
          cookies.some((header) => expiredCookie(header, invitationCookie))
        );
      }

      const start = performance.now();
      const timeout = await expiresBothCookies().catch(() => false);
      if (!timeout || !receivedLogout || performance.now() - start < 9_000)
        throw new Error("Protected sign-out HTTP timeout check failed.");

      await closeGateway(gateway);
      // The configured loopback address now refuses new connections.
      if (!(await expiresBothCookies().catch(() => false)))
        throw new Error("Protected sign-out HTTP refusal check failed.");
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "Protected sign-out HTTP timeout check failed." ||
        error.message === "Protected sign-out HTTP refusal check failed.")
    ) {
      throw error;
    }
    throw new Error("Could not run the protected sign-out HTTP checks.", {
      cause: error,
    });
  } finally {
    if (gateway.listening) await closeGateway(gateway);
  }
}
