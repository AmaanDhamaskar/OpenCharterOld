import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";

describe("worker dev command", () => {
  it.each(["shell", "env file"])(
    "shuts down on SIGINT with configuration from the %s",
    async (source) => {
      const root = await mkdtemp(join(tmpdir(), "opencharter-worker-"));
      const cwd = join(root, "apps", "worker");
      try {
        await cp(
          new URL("../scripts/dev.sh", import.meta.url),
          join(cwd, "scripts/dev.sh"),
        );
        await mkdir(join(cwd, "src"));
        await Promise.all([
          cp(new URL("./start.ts", import.meta.url), join(cwd, "src/start.ts")),
          cp(
            new URL("../package.json", import.meta.url),
            join(cwd, "package.json"),
          ),
        ]);
        await writeFile(
          join(cwd, "src/index.ts"),
          `
          const keepAlive = setInterval(() => {}, 60_000);
          process.once("SIGINT", () => clearInterval(keepAlive));
          console.log(process.env.WORKER_HEALTH_PORT);
        `,
        );

        const env = { ...process.env };
        if (source === "env file") {
          delete env.WORKER_HEALTH_PORT;
          await writeFile(
            join(root, ".env.local"),
            "WORKER_HEALTH_PORT=4242\n",
          );
        } else {
          env.WORKER_HEALTH_PORT = "4242";
        }

        const child = spawn("sh", ["scripts/dev.sh"], {
          cwd,
          env,
          detached: true,
          stdio: ["ignore", "pipe", "inherit"],
        });
        const lines = createInterface({ input: child.stdout });
        const exit = once(child, "exit", {
          signal: AbortSignal.timeout(5_000),
        });
        try {
          const [line] = await Promise.race([
            once(lines, "line", { signal: AbortSignal.timeout(3_000) }),
            exit.then(() => {
              throw new Error("Worker exited before reporting liveness");
            }),
          ]);
          expect(line).toBe("4242");
          process.kill(-child.pid!, "SIGINT");
          await expect(exit).resolves.toEqual([0, null]);
        } finally {
          lines.close();
          if (
            child.exitCode === null &&
            child.signalCode === null &&
            child.pid
          ) {
            process.kill(-child.pid, "SIGKILL");
          }
        }
      } finally {
        await rm(root, { force: true, recursive: true });
      }
    },
    7_000,
  );
});
