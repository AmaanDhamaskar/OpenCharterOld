import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { EquityDashboard } from "./dashboard";

const {
  allowsPrivateViewOpen,
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
  readEquityDashboard,
} = vi.hoisted(() => ({
  allowsPrivateViewOpen: vi.fn(),
  getDefaultCompanyId: vi.fn(),
  getSessionMembership: vi.fn(),
  getSessionUser: vi.fn(),
  readEquityDashboard: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../../../lib/auth/session", () => ({
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
}));
vi.mock("../../../lib/equity/private-view-request", () => ({
  allowsPrivateViewOpen,
}));
vi.mock("../../../lib/equity/dashboard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/equity/dashboard")>()),
  readEquityDashboard,
}));

const companyId = "00000000-0000-4000-8000-000000000100";

async function openDashboard(search: string) {
  const dashboard = EquityDashboard({ companyId });
  const view = Children.toArray(dashboard.props.children)[1];
  if (
    !isValidElement<{ openAction: (query: string) => Promise<ReactNode> }>(view)
  ) {
    throw new Error("Expected the private Equity view.");
  }
  return view.props.openAction(search);
}

beforeEach(() => {
  vi.resetAllMocks();
  allowsPrivateViewOpen.mockResolvedValue(true);
  getDefaultCompanyId.mockResolvedValue(companyId);
  getSessionUser.mockResolvedValue({ is_anonymous: false });
  getSessionMembership.mockResolvedValue({
    company_id: companyId,
    company_name: "Fictional Company",
    role: "member",
    workspace_scopes: ["equity"],
  });
});

it.each(["asOf=invalid", "asOf=2020-01-01&asOf=2020-01-02"])(
  "keeps authorized paths available without reading the ledger for %s",
  async (search) => {
    const html = renderToStaticMarkup(await openDashboard(search));
    expect(html).toContain("Choose a valid as-of date.");
    expect(html).toContain('href="/equity/timeline"');
    expect(html).toContain('href="/equity/vault"');
    expect(html).toContain('href="/equity/simulator"');
    expect(html).toContain('href="/equity/simulator/question"');
    expect(html).toContain('href="/equity/sharing"');
    expect(html).not.toContain('href="/equity/review"');
    expect(readEquityDashboard).not.toHaveBeenCalled();
  },
);

it("stops speculative opens before reading session, membership or ledger data", async () => {
  allowsPrivateViewOpen.mockResolvedValue(false);
  expect(await openDashboard("asOf=2020-01-01")).toBeNull();
  expect(getSessionUser).not.toHaveBeenCalled();
  expect(getDefaultCompanyId).not.toHaveBeenCalled();
  expect(getSessionMembership).not.toHaveBeenCalled();
  expect(readEquityDashboard).not.toHaveBeenCalled();
});

it.each([
  { role: "guest", workspace_scopes: [] },
  { role: "member", workspace_scopes: ["record"] },
])("withholds navigation without Equity access (%j)", async (membership) => {
  getSessionMembership.mockResolvedValue(membership);
  expect(await openDashboard("asOf=invalid")).toBeNull();
  expect(readEquityDashboard).not.toHaveBeenCalled();
});
