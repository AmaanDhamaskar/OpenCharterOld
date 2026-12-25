import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import SimulatorQuestionPage from "./page";

vi.mock("server-only", () => ({}));
vi.mock("../../../../../lib/workspace/membership", () => ({
  requireWorkspaceMembership: async () => ({
    membership: { role: "member", workspace_scopes: ["equity"] },
  }),
}));
vi.mock("./actions", () => ({ proposeSimulatorQuestion: vi.fn() }));

const workerOrigin = "https://worker.example.test";
const workerSecret = "x".repeat(32);

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  { origin: undefined, secret: workerSecret },
  { origin: "http://worker.example.test", secret: workerSecret },
  { origin: "https://worker.example.test:99999", secret: workerSecret },
  { origin: workerOrigin, secret: undefined },
  { origin: workerOrigin, secret: "too-short" },
])(
  "offers offline interpretation when transport configuration is incomplete or invalid",
  async ({ origin, secret }) => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    vi.stubEnv("WORKER_SECRET", secret);

    const html = renderToStaticMarkup(await SimulatorQuestionPage());
    expect(html).toContain("Propose inputs");
    expect(html).not.toContain('name="useAgent"');
  },
);

it.each([workerOrigin, "http://127.0.0.1:3001"])(
  "offers agent interpretation with a valid worker origin %s",
  async (origin) => {
    vi.stubEnv("VAULT_WORKER_ORIGIN", origin);
    vi.stubEnv("WORKER_SECRET", workerSecret);

    const html = renderToStaticMarkup(await SimulatorQuestionPage());
    expect(html).toContain('name="useAgent"');
  },
);
