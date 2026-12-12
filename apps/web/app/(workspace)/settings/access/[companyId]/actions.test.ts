import { expect, it, vi } from "vitest";
import { issueInvitation } from "./actions";

const {
  getSessionMembership,
  createSessionClient,
  invitationMailer,
  createInvitationToken,
} = vi.hoisted(() => ({
  getSessionMembership: vi.fn(),
  createSessionClient: vi.fn(),
  invitationMailer: vi.fn(),
  createInvitationToken: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
vi.mock("../../../../../lib/auth/session", () => ({ getSessionMembership }));
vi.mock("../../../../../lib/auth/supabase", () => ({ createSessionClient }));
vi.mock("../../../../../lib/auth/invitation-mail", () => ({
  invitationMailer,
}));
vi.mock("../../../../../lib/auth/invitation-token", () => ({
  createInvitationToken,
}));

it("rejects invitation issuance with only a member role in the requested company", async () => {
  const memberCompanyId = "00000000-0000-4000-8000-000000000002";
  const adminCompanyId = "00000000-0000-4000-8000-000000000003";
  getSessionMembership.mockImplementation(async (companyId: string) => ({
    company_id: companyId,
    role: companyId === adminCompanyId ? "admin" : "member",
    company_name: "Fictional company",
  }));
  const rpc = vi.fn();
  createSessionClient.mockResolvedValue({ rpc });

  const form = new FormData();
  form.set("email", "fictional-invitee@example.test");
  form.set("role", "member");
  form.set("approved", "yes");

  await expect(issueInvitation(memberCompanyId, form)).rejects.toThrow(
    `/settings/access/${memberCompanyId}?notice=failed`,
  );
  expect(getSessionMembership).toHaveBeenCalledExactlyOnceWith(memberCompanyId);
  expect(rpc).not.toHaveBeenCalled();
  expect(invitationMailer).not.toHaveBeenCalled();
  expect(createInvitationToken).not.toHaveBeenCalled();
});
