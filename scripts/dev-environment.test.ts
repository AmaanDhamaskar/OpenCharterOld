import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test("root dev forwards the web and worker shell settings only to their respective tasks", () => {
  const web = {
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: "54325",
    SMTP_FROM: "sender@example.test",
    SMTP_USER: "fictional-smtp-user",
    SMTP_PASSWORD: "fictional-smtp-password",
    VAULT_WORKER_ORIGIN: "http://127.0.0.1:3001",
  };
  const worker = {
    WORKER_HEALTH_PORT: "3001",
    WORKER_EXTRACTION_COMPANY_ID: "a1000000-0000-4000-8000-000000000001",
    APP_ENCRYPTION_KEY: "fictional-master-key",
    SUPABASE_SERVICE_ROLE_KEY: "fictional-service-key",
    OPENCHARTER_CONVERTER_LIBREOFFICE: "/opt/fictional-libreoffice",
  };
  const result = spawnSync("pnpm", ["dev", "--dry=json"], {
    env: { ...process.env, ...web, ...worker },
    encoding: "utf8",
  });
  expect(result.status).toBe(0);

  const { tasks } = JSON.parse(result.stdout) as {
    tasks: {
      taskId: string;
      environmentVariables: { passthrough: string[] };
    }[];
  };
  const scopedNames = new Set([...Object.keys(web), ...Object.keys(worker)]);
  const passedNames = (taskId: string) =>
    tasks
      .find((task) => task.taskId === taskId)
      ?.environmentVariables.passthrough.map((entry) => entry.split("=")[0])
      .filter((name) => scopedNames.has(name))
      .sort();

  expect(passedNames("@opencharter/web#dev")).toEqual(Object.keys(web).sort());
  expect(passedNames("@opencharter/worker#dev")).toEqual(
    Object.keys(worker).sort(),
  );
});
