import { beforeEach, expect, it, vi } from "vitest";
import AccessPage from "./page";

const {
  getSessionUser,
  getSessionMembership,
  createSessionClient,
  listMembers,
  listInvitations,
  stillCompanyAdmin,
} = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  getSessionMembership: vi.fn(),
  createSessionClient: vi.fn(),
  listMembers: vi.fn(),
  listInvitations: vi.fn(),
  stillCompanyAdmin: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("Not found");
  },
  redirect: (href: string) => {
    throw new Error(href);
  },
}));
vi.mock("./actions", () => ({}));
vi.mock("./access-listing", () => ({
  listMembers,
  listInvitations,
  stillCompanyAdmin,
}));
vi.mock("../../../../../lib/auth/session", () => ({
  getSessionUser,
  getSessionMembership,
}));
vi.mock("../../../../../lib/auth/supabase", () => ({ createSessionClient }));

const companyId = "00000000-0000-4000-8000-000000000100";
const actorId = "00000000-0000-4000-8000-000000000200";
const edge = "00000000-0000-4000-8000-000000000020";
const defaultInput = {
  params: Promise.resolve({ companyId }),
  searchParams: Promise.resolve({ members: `next~${edge}` }),
};

beforeEach(() => {
  vi.resetAllMocks();
  getSessionUser.mockResolvedValue({ id: actorId });
  getSessionMembership.mockResolvedValue({
    company_id: companyId,
    role: "admin",
  });
  createSessionClient.mockResolvedValue({});
  listMembers.mockResolvedValue({ items: [] });
  listInvitations.mockResolvedValue({ items: [] });
  stillCompanyAdmin.mockResolvedValue(false);
});

it("redirects an unauthenticated direct page request before querying any company", async () => {
  getSessionUser.mockResolvedValue(null);
  await expect(AccessPage(defaultInput)).rejects.toThrow("/sign-in");
  expect(getSessionMembership).not.toHaveBeenCalled();
  expect(listMembers).not.toHaveBeenCalled();
  expect(listInvitations).not.toHaveBeenCalled();
});

it.each([null, { role: "member" }])(
  "denies a direct page for an unauthorized company or role (%j)",
  async (membership) => {
    getSessionMembership.mockResolvedValue(membership);
    await expect(AccessPage(defaultInput)).rejects.toThrow("Not found");
    expect(getSessionMembership).toHaveBeenCalledExactlyOnceWith(companyId);
    expect(listMembers).not.toHaveBeenCalled();
    expect(listInvitations).not.toHaveBeenCalled();
  },
);

it("uses the canonical company UUID for a direct request with uppercase digits", async () => {
  getSessionMembership.mockResolvedValue(null);
  await expect(
    AccessPage({
      ...defaultInput,
      params: Promise.resolve({
        companyId: "00000000-0000-4000-8000-000000000ABC",
      }),
    }),
  ).rejects.toThrow("Not found");
  expect(getSessionMembership).toHaveBeenCalledExactlyOnceWith(
    "00000000-0000-4000-8000-000000000abc",
  );
});

it("rechecks admin authority after both roster reads and withholds already fetched data on revocation", async () => {
  listMembers.mockImplementation(async () => {
    expect(stillCompanyAdmin).not.toHaveBeenCalled();
    return { items: [{ email: "fictional-member@example.test" }] };
  });
  listInvitations.mockImplementation(async () => {
    expect(stillCompanyAdmin).not.toHaveBeenCalled();
    return { items: [{ email: "fictional-invitation@example.test" }] };
  });
  await expect(AccessPage(defaultInput)).rejects.toThrow("Not found");
  expect(listMembers).toHaveBeenCalledExactlyOnceWith({}, companyId, {
    direction: "next",
    position: edge,
  });
  expect(listInvitations).toHaveBeenCalledExactlyOnceWith(
    {},
    companyId,
    undefined,
  );
  expect(stillCompanyAdmin).toHaveBeenCalledExactlyOnceWith(
    {},
    companyId,
    actorId,
  );
});

it("ignores a malformed cursor before issuing any query for its list", async () => {
  await expect(
    AccessPage({
      ...defaultInput,
      searchParams: Promise.resolve({ members: "fictional@example.test" }),
    }),
  ).rejects.toThrow("Not found");
  expect(listMembers).not.toHaveBeenCalled();
  expect(listInvitations).toHaveBeenCalledExactlyOnceWith(
    {},
    companyId,
    undefined,
  );
});
