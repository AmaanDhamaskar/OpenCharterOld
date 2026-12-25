import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { runLiveEvals } from "./run.ts";

const passed = await runLiveEvals(
  process.env,
  join(homedir(), ".opencharter-evals"),
  (result) => {
    process.stdout.write(JSON.stringify(result) + "\n");
  },
);
if (!passed) process.exitCode = 1;
