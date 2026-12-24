import { once } from "node:events";
import { createServer, request, type IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";

type Observation = {
  resource: "auth" | "run" | "obligations";
  status: number;
  range?: string;
  exactCount?: boolean;
};

export async function withComplianceGateway(
  api: string,
  companyId: string,
  signal: AbortSignal,
  verify: (origin: string, observed: Observation[]) => Promise<void>,
  beforeFinalCheck: (observed: readonly Observation[]) => Promise<void>,
) {
  const observed: Observation[] = [];
  let unexpectedRequest = false;
  const server = createServer(async (incoming, response) => {
    try {
      const url = new URL(api);
      const target = incoming.url ?? "";
      let resource: Observation["resource"];
      if (incoming.method === "GET" && target === "/auth/v1/user") {
        resource = "auth";
      } else if (
        incoming.method === "POST" &&
        target === "/rest/v1/rpc/read_agent_run"
      ) {
        resource = "run";
        if (observed.some((entry) => entry.resource === "run")) {
          await beforeFinalCheck(observed);
        }
      } else if (
        incoming.method === "GET" &&
        target.startsWith("/rest/v1/obligations?")
      ) {
        resource = "obligations";
        url.search = target.slice("/rest/v1/obligations".length);
        if (url.searchParams.get("company_id") !== `eq.${companyId}`) {
          throw new Error();
        }
      } else {
        throw new Error();
      }
      url.pathname =
        resource === "obligations" ? "/rest/v1/obligations" : target;

      // Forward the original actor request. Record only the response metadata
      // the reader needs, and relay the gateway's status, headers and body.
      const upstream = await new Promise<IncomingMessage>((resolve, reject) => {
        const outgoing = request(url, {
          method: incoming.method,
          headers: { ...incoming.headers, host: url.host },
          agent: false,
          signal,
        });
        outgoing.once("error", reject);
        outgoing.once("response", resolve);
        incoming.once("error", () => outgoing.destroy());
        incoming.pipe(outgoing);
      });
      const status = upstream.statusCode ?? 502;
      observed.push({
        resource,
        status,
        ...(resource === "obligations" && {
          range: upstream.headersDistinct["content-range"]?.join(","),
          exactCount:
            incoming.headers.prefer === "count=exact" &&
            upstream.headersDistinct["preference-applied"]?.join(",") ===
              "count=exact",
        }),
      });
      response.writeHead(status, upstream.rawHeaders);
      await pipeline(upstream, response);
    } catch {
      unexpectedRequest = true;
      if (!response.headersSent) response.writeHead(502);
      response.end();
    }
  });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    await verify(`http://127.0.0.1:${address.port}`, observed);
    if (unexpectedRequest) throw new Error();
  } finally {
    const closed = new Promise<void>((resolve) =>
      server.close(() => resolve()),
    );
    server.closeAllConnections();
    await closed;
  }
}
