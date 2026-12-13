import { expect, it, vi } from "vitest";
import { issueInvitation, revokeMembership } from "./actions";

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

it("requires approval for a later member and forwards the exact revision when approved", async () => {
  const companyId = "00000000-0000-4000-8000-000000000100";
  const memberId = "00000000-0000-4000-8000-000000000003";
  const cursorId = "00000000-0000-4000-8000-000000000002";
  const updatedAt = "2026-12-01T12:00:00.123456+00:00";
  const rpc = vi.fn().mockResolvedValue({ error: null });
  createSessionClient.mockResolvedValue({ rpc });
  const form = new FormData();
  form.set("members", `next~${cursorId}`);
  form.set("invitations", "fictional-invitee@example.test");
  const pagedPath = `/settings/access/${companyId}?members=next%7E${cursorId}`;

  await expect(
    revokeMembership(companyId, memberId, updatedAt, form),
  ).rejects.toThrow(`${pagedPath}&notice=approve`);
  expect(rpc).not.toHaveBeenCalled();

  form.set("approved", "yes");
  await expect(
    revokeMembership(companyId, memberId, updatedAt, form),
  ).rejects.toThrow(`${pagedPath}&notice=membership-revoked`);
  expect(rpc).toHaveBeenCalledExactlyOnceWith("revoke_membership_access", {
    p_company_id: companyId,
    p_membership_id: memberId,
    p_expected_updated_at: updatedAt,
    p_approved: true,
  });
});
