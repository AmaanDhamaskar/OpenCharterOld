import { readFileSync } from "node:fs";
import process from "node:process";

export function readAgentStartupEnvironment() {
  if (process.platform !== "linux") return undefined;
  try {
    return readFileSync("/proc/self/environ");
  } catch {
    return undefined;
  }
}
