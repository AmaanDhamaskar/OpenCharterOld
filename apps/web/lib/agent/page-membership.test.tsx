import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import type { EmptyState, PageHeader, Tabs } from "@opencharter/ui";
import {
  Children,
  isValidElement,
  type ComponentProps,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FindingInbox } from "../../app/(workspace)/[workspace]/findings/inbox.tsx";
import WorkspaceFindingsPage from "../../app/(workspace)/[workspace]/findings/page.tsx";
import FindingEquitySource from "../../app/(workspace)/[workspace]/findings/[rowId]/page.tsx";
import WorkspacePage from "../../app/(workspace)/[workspace]/page.tsx";
import AgentRunHistoryPage from "../../app/(workspace)/agent-history/page.tsx";
import { proposeSimulatorQuestion } from "../../app/(workspace)/equity/simulator/question/actions.tsx";
import SimulatorQuestionPage from "../../app/(workspace)/equity/simulator/question/page.tsx";
import ApplicationLayout from "../../app/(workspace)/layout.tsx";
import type { WorkspaceShell } from "../../app/(workspace)/workspace-shell.tsx";
import { PrivateEquityView } from "../../components/equity/private-equity-view.tsx";
import { readBoundEquityLedgerWithEvidence } from "../equity/ledger-read.ts";
import {
  agentWorkspaceHeader,
  offlineQuestionEntry,
  sharedWorkspaceEntry,
} from "./workspace-entry.ts";

const { cookies, headers } = vi.hoisted(() => ({
  cookies: vi.fn(),
  headers: vi.fn(),
}));
vi.mock(
  "../../../../packages/core/src/verified-supabase-request.ts",
  () =>
    import("../../../../packages/core/src/verified-supabase-request.fixture.ts"),
);

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies, headers }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: (path: string) => {
    throw new Error("redirect " + path);
  },
}));
vi.mock("@opencharter/ui", () => ({
  EmptyState: ({ title }: ComponentProps<typeof EmptyState>) => <p>{title}</p>,
  PageHeader: ({ title }: ComponentProps<typeof PageHeader>) => (
    <h1>{title}</h1>
  ),
  Tabs: ({ defaultValue, items }: ComponentProps<typeof Tabs>) =>
    items.find(({ value }) => value === defaultValue)?.content ?? null,
}));
vi.mock("../../app/(workspace)/workspace-shell.tsx", () => ({
  WorkspaceShell: ({
    company,
    children,
  }: ComponentProps<typeof WorkspaceShell>) => (
    <main>
      <h1>{company}</h1>
      {children}
    </main>
  ),
}));
vi.mock("../../app/(workspace)/[workspace]/approval-actions.tsx", () => ({
  AgentApprovals: ({ companyId }: { companyId: string }) => (
    <p>{`Approvals for ${companyId}`}</p>
  ),
}));
vi.mock("../../app/(workspace)/compliance/_obligations/tracker.tsx", () => ({
  ObligationTracker: () => null,
}));
vi.mock("../../app/(workspace)/equity/dashboard.tsx", () => ({
  EquityDashboard: () => null,
}));
vi.mock(
  "../../app/(workspace)/equity/simulator/question/question-form.tsx",
  () => ({
    QuestionForm: ({ agentAvailable }: { agentAvailable: boolean }) => (
      <p>
        {agentAvailable ? "Agent option available" : "Offline interpretation"}
      </p>
    ),
  }),
);
vi.mock("../../app/(workspace)/agent-history/history.tsx", () => ({
  AgentRunHistory: () => null,
}));
vi.mock("../../app/(workspace)/[workspace]/findings/inbox.tsx", () => ({
  FindingInbox: () => null,
}));
vi.mock("../../components/equity/private-equity-view.tsx", () => ({
  PrivateEquityView: () => null,
}));

const origin = "http://127.0.0.1:54321";
const key = "synthetic-public-key";
const guid = (value: number) =>
  "00000000-0000-4000-8000-" + String(value).padStart(12, "0");
const company = guid(1);
const userId = guid(2);
const foreignId = guid(3);
const grant = {
  company_id: company,
  user_id: userId,
  id: guid(4),
  role: "member",
  workspace_scopes: ["equity"],
  updated_at: "2026-12-01T01:02:03.123456Z",
};
const rows = Array.from({ length: 251 }, (_, index) => {
  const id = "fictional-transaction-" + (index + 1);
  return {
    company_id: company,
    id: guid(index + 10),
    ledger_revision: "1",
    position: index + 1,
    source: "native",
    object_type: "TX_STOCK_ISSUANCE",
    ocf_id: id,
    payload: {
      id,
      object_type: "TX_STOCK_ISSUANCE",
      quantity: "9007199254740993.00000000001",
    },
  };
});
const rowId = rows[0].id;
const auth = "/auth/v1/user";
const defaultCompanyRpc = "/rest/v1/rpc/get_default_company_id";
const memberships = "/rest/v1/memberships";
const objects = "/rest/v1/ocf_objects";
const postedEvidence = "/rest/v1/rpc/read_posted_equity_evidence";
const findings = "/rest/v1/rpc/list_workspace_findings";
const dispatch = vi.fn<typeof fetch>();
const initialReads = [auth, defaultCompanyRpc, memberships];

let companyId: string | null;
let user: { id: string; is_anonymous: boolean };
let accessToken: string;
let membership: typeof grant;
let beforeReply: (url: URL) => Promise<void>;

function useSession(id = userId, anonymous = false) {
  user = { id, is_anonymous: anonymous };
  const expiresAt = Math.floor(Date.now() / 1_000) + 3_600;
  const claims = Buffer.from(
    JSON.stringify({ sub: id, role: "authenticated", exp: expiresAt }),
  ).toString("base64url");
  const header = Buffer.from(JSON.stringify({ alg: "HS256" })).toString(
    "base64url",
  );
  accessToken = [header, claims, "fixture"].join(".");
  const session = {
    access_token: accessToken,
    refresh_token: "synthetic-refresh-token",
    expires_at: expiresAt,
    expires_in: 3_600,
    token_type: "bearer",
    user,
  };
  const cookie = Buffer.from(JSON.stringify(session)).toString("base64url");
  cookies.mockResolvedValue({
    getAll: () => [{ name: "sb-127-auth-token", value: "base64-" + cookie }],
    set: () => {},
  });
}

function exactRows(page: unknown[], total = page.length, offset = 0) {
  return Response.json(page, {
    status: page.length < total ? 206 : 200,
    headers: {
      "Content-Range": page.length
        ? offset + "-" + (offset + page.length - 1) + "/" + total
        : "*/0",
      "Preference-Applied": "handling=strict, count=exact, timezone=UTC",
    },
  });
}

function gatewayResponse(url: URL, init?: RequestInit) {
  const query = url.searchParams;
  if (url.pathname === auth) return Response.json(user);
  if (url.pathname === defaultCompanyRpc) return Response.json(companyId);
  if (url.pathname === memberships) {
    expect(query.get("company_id")).toBe("eq." + companyId);
    expect(query.get("user_id")).toBe("eq." + user.id);
    if (query.get("select")?.includes("companies!inner")) {
      const { company_id, role, workspace_scopes } = membership;
      return Response.json([
        {
          company_id,
          role,
          workspace_scopes,
          companies: { name: "Fictional company" },
        },
      ]);
    }
    return query.get("limit") === "1"
      ? exactRows([membership])
      : Response.json([membership]);
  }
  if (url.pathname === objects) {
    expect(query.get("company_id")).toBe("eq." + company);
    if (query.get("limit") === "1") {
      const { company_id, id, ledger_revision, position } = rows.at(-1)!;
      return exactRows(
        [{ company_id, id, ledger_revision, position }],
        rows.length,
      );
    }
    const offset = Number(query.get("offset"));
    return exactRows(rows.slice(offset, offset + 250), rows.length, offset);
  }
  if (url.pathname === postedEvidence) {
    const request = JSON.parse(String(init?.body));
    expect(request).toMatchObject({
      p_company_id: company,
      p_membership_id: grant.id,
      p_membership_updated_at: grant.updated_at,
    });
    return Response.json({
      company_id: company,
      actor_id: userId,
      membership_id: grant.id,
      membership_updated_at: grant.updated_at,
      items: rows
        .filter(({ id }) => request.p_transaction_row_ids.includes(id))
        .map(({ id }) => ({
          transaction_row_id: id,
          instrument: null,
          consent: null,
        })),
    });
  }
  if (url.pathname === findings) {
    expect(JSON.parse(String(init?.body))).toMatchObject({
      p_company_id: company,
      p_actor_id: userId,
      p_membership_id: grant.id,
      p_workspace_scope: "equity",
    });
    return Response.json([]);
  }
  throw new Error("Unexpected synthetic endpoint");
}

const requestedPaths = () =>
  dispatch.mock.calls.map(([input]) => new URL(String(input)).pathname);

function expectProtectedDispatches() {
  for (const [, init] of dispatch.mock.calls) {
    const requestHeaders = new Headers(init?.headers);
    expect(requestHeaders.get("accept-encoding")).toBe("identity");
    expect(requestHeaders.get("cache-control")).toBe("no-store, no-cache");
    expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  }
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", key);
  vi.stubEnv("WEB_AGENT_HISTORY_ENABLED", "1");
  vi.stubEnv("VAULT_WORKER_ORIGIN", "http://127.0.0.1:3001");
  vi.stubEnv("WORKER_SECRET", "x".repeat(32));
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", undefined);
  companyId = company;
  membership = grant;
  beforeReply = async () => {};
  useSession();
  headers.mockResolvedValue(new Headers({ "sec-fetch-site": "same-origin" }));
  dispatch.mockReset().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(origin);
    const requestHeaders = new Headers(init?.headers);
    expect(requestHeaders.get("apikey")).toBe(key);
    expect(requestHeaders.get("authorization")).toBe("Bearer " + accessToken);
    await beforeReply(url);
    return gatewayResponse(url, init);
  });
  vi.stubGlobal("fetch", dispatch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const openWorkspacePage = (workspace: string) =>
  WorkspacePage({
    params: Promise.resolve({ workspace }),
    searchParams: Promise.resolve({}),
  });
const openApprovalsInbox = () => openWorkspacePage("inbox");
const openInbox = (workspace = "equity") =>
  WorkspaceFindingsPage({
    params: Promise.resolve({ workspace }),
    searchParams: Promise.resolve({}),
  });
const openSource = () =>
  FindingEquitySource({
    params: Promise.resolve({ workspace: "equity", rowId }),
    searchParams: Promise.resolve({}),
  });
function openLayout(entry: string | null = "1") {
  headers.mockResolvedValue(
    new Headers(entry === null ? {} : { [agentWorkspaceHeader]: entry }),
  );
  return ApplicationLayout({ children: <p>Fictional workspace view</p> });
}
const pageEntries = [
  ["history", AgentRunHistoryPage],
  ["financing question", SimulatorQuestionPage],
  ["findings", openInbox],
  ["approvals inbox", openApprovalsInbox],
  ["source", openSource],
  ["layout", openLayout],
] as const;

type PrivateViewProps = ComponentProps<typeof PrivateEquityView>;
type InboxProps = ComponentProps<typeof FindingInbox>;

async function openAction() {
  const page = await openSource();
  const view = Children.toArray(page.props.children).find(
    (child): child is ReactElement<PrivateViewProps> =>
      isValidElement(child) && child.type === PrivateEquityView,
  );
  if (!view) throw new Error("Missing private view");
  expect(Object.keys(view.props).sort()).toEqual([
    "openAction",
    "pathname",
    "pending",
    "unavailable",
  ]);
  return view.props.openAction;
}

describe.each(pageEntries)("%s page membership", (_title, loadPage) => {
  it("uses the verified transport for Auth and membership", async () => {
    await expect(loadPage()).resolves.toBeDefined();
    expect(requestedPaths()).toEqual(initialReads);
    expectProtectedDispatches();
  });

  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["NODE_DEBUG", "http"],
  ])("refuses %s before any credentialed dispatch", async (name, value) => {
    vi.stubEnv(name, value);
    await expect(loadPage()).rejects.toMatchObject({ code: "unavailable" });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("redirects a signed-out visitor to sign-in", async () => {
    cookies.mockResolvedValue({ getAll: () => [], set: () => {} });
    await expect(loadPage()).rejects.toThrow("redirect /sign-in");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("redirects when the membership belongs to another company", async () => {
    membership = { ...grant, company_id: foreignId };
    await expect(loadPage()).rejects.toThrow(/^redirect \/$/u);
    expect(requestedPaths()).toEqual(initialReads);
  });
});

describe.each([
  ["layout", openLayout],
  ["financing question", SimulatorQuestionPage],
  ["approvals inbox", openApprovalsInbox],
] as const)("%s asynchronous membership checks", (_title, loadPage) => {
  it("checks TLS settings after waiting for the cookie store", async () => {
    const store = await cookies();
    cookies.mockImplementationOnce(async () => {
      await Promise.resolve();
      vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
      return store;
    });
    await expect(loadPage()).rejects.toMatchObject({ code: "unavailable" });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("checks diagnostics after the last membership response", async () => {
    beforeReply = async (url) => {
      if (url.pathname === memberships) {
        await Promise.resolve();
        vi.stubEnv("NODE_DEBUG", "http");
      }
    };
    await expect(loadPage()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestedPaths()).toEqual(initialReads);
  });
});

it("renders inbox approvals for the company verified by the page", async () => {
  membership = { ...grant, role: "admin" };
  const markup = renderToStaticMarkup(await openApprovalsInbox());
  expect(markup).toContain("<h1>Inbox</h1>");
  expect(markup).toContain("Approvals for " + company);
  expect(requestedPaths()).toEqual(initialReads);
  expectProtectedDispatches();
});

it("honors a role change between layout and inbox reads", async () => {
  membership = { ...grant, role: "admin" };
  await openLayout();
  expect(requestedPaths()).toEqual(initialReads);

  dispatch.mockClear();
  membership = grant;
  const markup = renderToStaticMarkup(await openApprovalsInbox());
  expect(markup).toContain("<h1>Inbox</h1>");
  expect(markup).toContain("Administrator access required");
  expect(markup).not.toContain("Approvals for ");
  expect(requestedPaths()).toEqual(initialReads);
  expectProtectedDispatches();
});

it("denies the inbox after loss of the default company", async () => {
  membership = { ...grant, role: "admin" };
  await openLayout();
  dispatch.mockClear();
  companyId = null;
  await expect(openApprovalsInbox()).rejects.toThrow(/^redirect \/$/u);
  expect(requestedPaths()).toEqual([auth, defaultCompanyRpc]);
  expectProtectedDispatches();
});

it("keeps Settings on the shared membership path", async () => {
  membership = { ...grant, role: "admin" };
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  vi.stubEnv("NODE_DEBUG", "http");
  const markup = renderToStaticMarkup(await openWorkspacePage("settings"));
  expect(markup).toContain("<h1>Settings</h1>");
  expect(requestedPaths().filter((path) => path !== auth)).toEqual([
    defaultCompanyRpc,
    memberships,
  ]);
  expect(requestedPaths()[0]).toBe(auth);
  for (const [, init] of dispatch.mock.calls)
    expect(new Headers(init?.headers).has("accept-encoding")).toBe(false);
});

it("renders the protected layout with scoped navigation and no session credentials", async () => {
  const shell = await openLayout();
  const props: ComponentProps<typeof WorkspaceShell> = shell.props;
  expect(props.canSearch).toBe(true);
  expect(props.groups.flatMap(({ items }) => items)).toContainEqual({
    label: "Agent run history",
    href: "/agent-history",
  });
  const markup = renderToStaticMarkup(shell);
  expect(markup).toContain("Fictional company");
  expect(markup).toContain("Fictional workspace view");
  const serialized = JSON.stringify(props) + markup;
  for (const secret of [accessToken, key, "synthetic-refresh-token"])
    expect(serialized).not.toContain(secret);

  useSession(userId, true);
  const anonymous = await openLayout();
  const anonymousProps: ComponentProps<typeof WorkspaceShell> = anonymous.props;
  expect(anonymousProps.groups.map(({ label }) => label)).not.toContain(
    "Personal",
  );
});

it("keeps the ordinary layout on the shared Auth and membership path", async () => {
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  vi.stubEnv("NODE_DEBUG", "http");
  const shell = await openLayout(sharedWorkspaceEntry);
  expect(renderToStaticMarkup(shell)).toContain("Fictional workspace view");
  expect(requestedPaths().filter((path) => path !== auth)).toEqual([
    defaultCompanyRpc,
    memberships,
  ]);
  expect(requestedPaths()[0]).toBe(auth);
  for (const [, init] of dispatch.mock.calls)
    expect(new Headers(init?.headers).has("accept-encoding")).toBe(false);
});

it.each([null, offlineQuestionEntry])(
  "uses verified layout Auth on an Agent deployment with marker %s",
  async (entry) => {
    vi.stubEnv("NODE_DEBUG", "http");
    await expect(openLayout(entry)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(dispatch).not.toHaveBeenCalled();
  },
);

it("checks financing scope on the page after successful layout access", async () => {
  await openLayout();
  dispatch.mockClear();
  membership = { ...grant, workspace_scopes: ["compliance"] };
  expect(renderToStaticMarkup(await SimulatorQuestionPage())).toContain(
    "Simulation unavailable",
  );
  expect(requestedPaths()).toEqual(initialReads);
  expectProtectedDispatches();
});

it("renders the offline question with independent layout and page membership", async () => {
  vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  await expect(openLayout(offlineQuestionEntry)).resolves.toBeDefined();
  const markup = renderToStaticMarkup(await SimulatorQuestionPage());
  expect(markup).toContain("Offline interpretation");
  expect(markup).not.toContain("Agent option available");
  expect(requestedPaths()).toEqual([...initialReads, ...initialReads]);
  expectProtectedDispatches();
});

describe.each([
  ["layout", () => openLayout(offlineQuestionEntry)],
  ["page", SimulatorQuestionPage],
] as const)("offline question %s", (_name, loadPage) => {
  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0", false],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0", true],
    ["NODE_DEBUG", "http", false],
    ["NODE_DEBUG", "http", true],
  ])("refuses %s=%s (after Auth: %s)", async (env, value, afterAuth) => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
    if (afterAuth) {
      beforeReply = async () => {
        vi.stubEnv(env, value);
      };
    } else {
      vi.stubEnv(env, value);
    }

    await expect(loadPage()).rejects.toMatchObject({ code: "unavailable" });
    expect(requestedPaths()).toEqual(afterAuth ? [auth] : []);
  });
});

describe("offline financing question actions", () => {
  const question =
    "What happens if we raise $4m at $20m pre-money, add 1,000,000 pool shares pre-money, and allocate $3m to the lead?";
  const unavailable =
    "Equity simulation is unavailable for your current session.";

  async function reviewQuestion() {
    const review = await proposeSimulatorQuestion(question);
    if (!("proposal" in review)) throw new Error("Expected a proposal");
    const form = new FormData();
    for (const [field, value] of Object.entries(review.proposal)) {
      if (value !== null) form.set(field, value);
    }
    form.set("confirmed", "yes");
    return { review, form };
  }

  beforeEach(() => {
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", "1");
  });

  it("uses verified Auth and ledger reads for the proposal and confirmation", async () => {
    const { review, form } = await reviewQuestion();
    expect(review.proposal).toMatchObject({
      cash: "4000000",
      valuation: "20000000",
      valuationBasis: "pre-money",
    });
    expect(requestedPaths()).toEqual(
      expect.arrayContaining([auth, defaultCompanyRpc, memberships, objects]),
    );
    expectProtectedDispatches();

    dispatch.mockClear();
    await expect(review.confirmAction(form)).resolves.toHaveProperty("result");
    expect(requestedPaths()).toEqual(
      expect.arrayContaining([auth, defaultCompanyRpc, memberships, objects]),
    );
    expectProtectedDispatches();
    for (const [input, init] of dispatch.mock.calls) {
      const { pathname } = new URL(String(input));
      expect(init?.method).toBe(
        pathname === defaultCompanyRpc ? "POST" : "GET",
      );
    }
  });

  it("refuses a submitted Agent option before dispatch", async () => {
    await expect(proposeSimulatorQuestion(question, true)).resolves.toEqual({
      message:
        "The agent could not propose inputs. Clear the agent option to use offline interpretation.",
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("rechecks the deployment mode before confirming", async () => {
    const { review, form } = await reviewQuestion();
    vi.stubEnv("WEB_FINANCING_QUESTION_OFFLINE_ONLY", undefined);
    dispatch.mockClear();
    await expect(review.confirmAction(form)).resolves.toEqual({
      message: "The financing question mode changed. Review a fresh proposal.",
      reopen: true,
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["NODE_DEBUG", "http"],
  ])("refuses proposal dispatch under %s=%s", async (env, value) => {
    vi.stubEnv(env, value);
    await expect(proposeSimulatorQuestion(question)).resolves.toEqual({
      message: unavailable,
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["NODE_DEBUG", "http"],
  ])(
    "halts both actions when %s becomes %s during a ledger read",
    async (env, value) => {
      const { review, form } = await reviewQuestion();
      beforeReply = async (url) => {
        if (url.pathname === objects && url.searchParams.get("offset") === "0")
          vi.stubEnv(env, value);
      };

      dispatch.mockClear();
      await expect(proposeSimulatorQuestion(question)).resolves.toEqual({
        message: unavailable,
      });
      expect(requestedPaths().at(-1)).toBe(objects);
      expect(requestedPaths().filter((path) => path === objects)).toHaveLength(
        2,
      );
      expectProtectedDispatches();

      vi.stubEnv(env, undefined);
      dispatch.mockClear();
      await expect(review.confirmAction(form)).resolves.toEqual({
        message: unavailable,
        reopen: true,
      });
      expect(requestedPaths().at(-1)).toBe(objects);
      expect(requestedPaths().filter((path) => path === objects)).toHaveLength(
        2,
      );
      expectProtectedDispatches();
    },
  );
});

it("blocks a tenant lookup when diagnostics change during Auth", async () => {
  beforeReply = async () => {
    await Promise.resolve();
    vi.stubEnv("NODE_DEBUG", "http");
  };
  await expect(AgentRunHistoryPage()).rejects.toMatchObject({
    code: "unavailable",
  });
  expect(requestedPaths()).toEqual([auth]);
});

it("stops the page read after the deadline expires during Auth", async () => {
  const expired = performance.now() + 20_000;
  beforeReply = async () => {
    await Promise.resolve();
    vi.spyOn(performance, "now").mockReturnValue(expired);
  };
  await expect(AgentRunHistoryPage()).rejects.toMatchObject({
    code: "timeout",
  });
  expect(requestedPaths()).toEqual([auth]);
});

it("keeps the history flag and anonymous access restrictions", async () => {
  vi.stubEnv("WEB_AGENT_HISTORY_ENABLED", "0");
  await expect(AgentRunHistoryPage()).rejects.toThrow("not found");
  vi.stubEnv("WEB_AGENT_HISTORY_ENABLED", "1");
  useSession(userId, true);
  await expect(AgentRunHistoryPage()).rejects.toThrow("not found");
  await expect(openSource()).rejects.toThrow("not found");
});

it("limits the findings list to the authorized workspace", async () => {
  await expect(openInbox("compliance")).rejects.toThrow("not found");
  const page = await openInbox();
  const view = Children.toArray(page.props.children).find(
    (child): child is ReactElement<InboxProps> =>
      isValidElement(child) && child.type === FindingInbox,
  );
  if (!view) throw new Error("Missing findings view");
  await expect(view.props.loadAction()).resolves.toEqual({
    status: "ok",
    findings: [],
    next: null,
  });
  expectProtectedDispatches();
});

describe("private posted Equity source action", () => {
  it("renders the exact posted record after fresh checks", async () => {
    const open = await openAction();
    dispatch.mockClear();
    const content = renderToStaticMarkup(await open(""));
    expect(content).toContain(rows[0].ocf_id);
    expect(content).toContain(rows[0].payload.quantity);
    expect(content).not.toContain(rows.at(-1)!.ocf_id);
    const paths = requestedPaths();
    expect(paths.filter((path) => path === postedEvidence)).toHaveLength(2);
    expect(paths.filter((path) => path === auth)).toHaveLength(5);
    expectProtectedDispatches();
  });

  it("rejects query strings and prefetches without dispatch", async () => {
    const open = await openAction();
    dispatch.mockClear();
    await expect(open("source=other")).resolves.toBeNull();
    headers.mockResolvedValue(
      new Headers({
        "sec-fetch-site": "same-origin",
        "next-router-prefetch": "1",
      }),
    );
    await expect(open("")).resolves.toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"],
    ["NODE_DEBUG", "http"],
  ])("checks %s again when invoked", async (name, value) => {
    const open = await openAction();
    dispatch.mockClear();
    vi.stubEnv(name, value);
    await expect(open("")).resolves.toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each(["company", "user", "role"])(
    "returns no source after a %s change",
    async (changed) => {
      const open = await openAction();
      dispatch.mockClear();
      if (changed === "company") {
        companyId = foreignId;
        membership = { ...grant, company_id: foreignId };
      }
      if (changed === "user") useSession(foreignId);
      if (changed === "role") membership = { ...grant, workspace_scopes: [] };
      await expect(open("")).resolves.toBeNull();
      expect(requestedPaths()).not.toContain(objects);
      expect(requestedPaths()).not.toContain(postedEvidence);
    },
  );

  it.each([
    { path: objects, env: "NODE_TLS_REJECT_UNAUTHORIZED", value: "0" },
    { path: postedEvidence, env: "NODE_DEBUG", value: "http" },
  ])("stops before the next page of $path", async ({ path, env, value }) => {
    const open = await openAction();
    dispatch.mockClear();
    beforeReply = async (url) => {
      if (
        url.pathname === path &&
        (path !== objects || url.searchParams.get("offset") === "0")
      ) {
        await Promise.resolve();
        vi.stubEnv(env, value);
      }
    };
    await expect(open("")).resolves.toBeNull();
    const paths = requestedPaths();
    expect(paths.at(-1)).toBe(path);
    expect(paths.filter((entry) => entry === path)).toHaveLength(
      path === objects ? 2 : 1,
    );
  });
});

it("keeps independent Equity reads on the standalone transport", async () => {
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  const { snapshot } = await readBoundEquityLedgerWithEvidence(
    { mode: "initial", companyId: company, userId },
    decodeProposalJsonBytes,
  );
  expect(snapshot.postedEvidence).toHaveLength(rows.length);
  const first = dispatch.mock.calls[0][1];
  expect(new Headers(first?.headers).has("accept-encoding")).toBe(false);
});
