import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test("root dev forwards SMTP shell settings only to the web task", () => {
  const smtp = {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "54325",
    SMTP_FROM: "sender@example.test",
    SMTP_USER: "fictional-smtp-user",
    SMTP_PASSWORD: "fictional-smtp-password",
  };
  const result = spawnSync("pnpm", ["dev", "--dry=json"], {
    env: { ...process.env, ...smtp },
    encoding: "utf8",
  });
  expect(result.status).toBe(0);

  const { tasks } = JSON.parse(result.stdout) as {
    tasks: {
      taskId: string;
      environmentVariables: { passthrough: string[] };
    }[];
  };
  const smtpNames = (taskId: string) =>
    tasks
      .find((task) => task.taskId === taskId)
      ?.environmentVariables.passthrough.map((entry) => entry.split("=")[0])
      .filter((name) => name.startsWith("SMTP_"))
      .sort();

  expect(smtpNames("@opencharter/web#dev")).toEqual(Object.keys(smtp).sort());
  expect(smtpNames("@opencharter/worker#dev")).toEqual([]);
});
