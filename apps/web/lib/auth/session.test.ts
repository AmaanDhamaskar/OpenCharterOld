import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultCompanyId, getSessionMembership } from "./session";

const { createSessionClient } = vi.hoisted(() => ({
  createSessionClient: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./supabase", () => ({ createSessionClient }));

const userId = "00000000-0000-4000-8000-000000000001";
const companyId = "00000000-0000-4000-8000-000000000002";
const getUser = vi.fn();
const rpc = vi.fn();
const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  createSessionClient.mockResolvedValue({ auth: { getUser }, rpc, from });
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  from.mockReturnValue({ select });
  select.mockReturnValue({ eq, maybeSingle });
  eq.mockReturnThis();
});

describe("session company discovery", () => {
  it("asks for a default ID without sending an actor or reading memberships", async () => {
    rpc.mockResolvedValue({ data: companyId, error: null });

    await expect(getDefaultCompanyId()).resolves.toBe(companyId);
    expect(getUser).toHaveBeenCalledBefore(rpc);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("get_default_company_id");
    expect(from).not.toHaveBeenCalled();
  });

  it("returns null when the caller has no default company", async () => {
    rpc.mockResolvedValue({ data: null, error: null });

    await expect(getDefaultCompanyId()).resolves.toBeNull();
  });
});

describe("session membership details", () => {
  it("fetches only the verified user's membership in the requested company", async () => {
    maybeSingle.mockResolvedValue({
      data: {
        company_id: companyId,
        role: "member",
        workspace_scopes: ["record"],
        companies: { name: "Fictional company" },
      },
      error: null,
    });

    await expect(getSessionMembership(companyId)).resolves.toEqual({
      company_id: companyId,
      company_name: "Fictional company",
      role: "member",
      workspace_scopes: ["record"],
    });
    expect(getUser).toHaveBeenCalledBefore(from);
    expect(from).toHaveBeenCalledExactlyOnceWith("memberships");
    expect(eq.mock.calls).toEqual([
      ["user_id", userId],
      ["company_id", companyId],
    ]);
    expect(maybeSingle).toHaveBeenCalledOnce();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("returns null when the verified user has no matching membership", async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(getSessionMembership(companyId)).resolves.toBeNull();
  });
});

it("skips discovery and company reads if Auth cannot verify the user", async () => {
  getUser.mockResolvedValue({
    data: { user: null },
    error: new Error("Auth failed"),
  });

  await expect(getDefaultCompanyId()).resolves.toBeNull();
  await expect(getSessionMembership(companyId)).resolves.toBeNull();
  expect(rpc).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});
