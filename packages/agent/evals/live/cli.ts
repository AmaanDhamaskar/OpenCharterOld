import { userInfo } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { runLiveEvals } from "./run.ts";

try {
  const passed = await runLiveEvals(
    process.env,
    join(userInfo().homedir, ".opencharter-evals"),
    (result) => {
      process.stdout.write(JSON.stringify(result) + "\n");
    },
  );
  if (!passed) process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
