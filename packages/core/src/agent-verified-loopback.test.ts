import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const run = promisify(execFile);
const fixture = fileURLToPath(
  new URL("./agent-verified-loopback.fixture.ts", import.meta.url),
);
const clients =
  process.platform === "linux" ? ["agent", "standalone"] : ["standalone"];

it.each(clients)(
  "%s uses a direct loopback connection with startup proxying enabled",
  async (client) => {
    let proxyRequests = 0;
    const proxy = createServer((_request, response) => {
      proxyRequests++;
      response.writeHead(407).end();
    });
    proxy.on("connect", (_request, socket) => {
      proxyRequests++;
      socket.end(
        "HTTP/1.1 407 Proxy Authentication Required\r\n" +
          "Content-Length: 0\r\nConnection: close\r\n\r\n",
      );
    });
    try {
      await once(proxy.listen(0, "127.0.0.1"), "listening");
      const address = proxy.address();
      if (!address || typeof address === "string")
        throw new Error("Missing fixture proxy address");
      const proxyOrigin = "http://127.0.0.1:" + address.port;
      const passed = await run(process.execPath, [fixture, client], {
        env: {
          NODE_USE_ENV_PROXY: "1",
          HTTP_PROXY: proxyOrigin,
          HTTPS_PROXY: proxyOrigin,
          NO_PROXY: "",
        },
        timeout: 8_000,
      }).then(
        ({ stdout, stderr }) => stdout.length === 0 && stderr.length === 0,
        () => false,
      );
      // Only the credential-free control may reach the proxy.
      expect(proxyRequests).toBe(1);
      expect(passed).toBe(true);
    } finally {
      proxy.closeAllConnections();
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  },
  10_000,
);
