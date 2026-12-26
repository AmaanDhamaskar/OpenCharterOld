import { loadEnvFile } from "node:process";

try {
  loadEnvFile(new URL("../../../.env.local", import.meta.url));
} catch (error) {
  if (
    !(error instanceof Error) ||
    !("code" in error) ||
    error.code !== "ENOENT"
  ) {
    console.error("Worker could not load .env.local.");
    process.exit(1);
  }
}

await import("./index.ts");
