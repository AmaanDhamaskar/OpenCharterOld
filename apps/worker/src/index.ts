import { createHealthServer } from "./health.ts";
import { createSupabaseVaultAuthorizer } from "./vault-auth.ts";

const host = "127.0.0.1";
const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);

if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error("WORKER_HEALTH_PORT must be an integer from 1 to 65535.");
  process.exit(1);
}

const server = createHealthServer({
  authorize: createSupabaseVaultAuthorizer(process.env),
});
server.on("error", () => {
  console.error("Worker health server could not start.");
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.info(
    `Worker health server listening at http://${host}:${port}/health`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close());
}
