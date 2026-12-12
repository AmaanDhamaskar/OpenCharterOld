import { describe, expect, it } from "vitest";
import {
  getInvitationStatus,
  type Invitation,
  invitationAssignmentSchema,
  invitationSchema,
  roleSchema,
} from "./index.ts";

const email = "counsel@lumen.example";

const invitation: Invitation = {
  id: "ef643363-a18a-41cd-8491-07ba8955e003",
  company_id: "ef643363-a18a-41cd-8491-07ba8955e001",
  email,
  role: "counsel",
  workspace_scopes: ["legal"],
  created_at: "2026-12-01T12:00:00Z",
  updated_at: "2026-12-01T12:00:00Z",
  created_by: "ef643363-a18a-41cd-8491-07ba8955e002",
  expires_at: "2026-12-08T12:00:00+00:00",
  accepted_at: null,
  revoked_at: null,
};

describe("invitation assignment", () => {
  it.each(roleSchema.options)("accepts a valid %s invitation", (role) => {
    const input = { role, email, workspace_scopes: [] };
    expect(invitationAssignmentSchema.parse(input)).toEqual(input);
  });

  it("normalizes an invitee's email on submission", () => {
    const input = {
      role: "advisor",
      email: " ADVISOR@LUMEN.EXAMPLE ",
      workspace_scopes: ["fundraising"],
    };
    expect(invitationAssignmentSchema.parse(input)).toEqual({
      ...input,
      email: "advisor@lumen.example",
    });
  });

  it.each([
    { email: "counsel" },
    { role: "owner" },
    { workspace_scopes: ["compliance"] },
    { workspace_scopes: ["legal", "legal"] },
    { workspace_scopes: undefined },
    { role: "guest", workspace_scopes: ["governance"] },
    { accepted_at: "2026-12-02T12:00:00Z" },
  ])("rejects invalid submitted fields %j", (fields) => {
    expect(
      invitationAssignmentSchema.safeParse({
        email,
        role: "counsel",
        workspace_scopes: ["legal"],
        ...fields,
      }).success,
    ).toBe(false);
  });
});

describe("stored invitation and lifecycle status", () => {
  it("accepts an exact visible invitation row without a hash", () => {
    expect(invitationSchema.parse(invitation)).toEqual(invitation);
    expect(
      invitationSchema.safeParse({ ...invitation, token_hash: "0".repeat(64) })
        .success,
    ).toBe(false);
  });

  it("expires at the recorded instant, including when the stored timestamp has an offset", () => {
    const row = { ...invitation, expires_at: "2026-12-08T13:00:00+01:00" };
    expect(getInvitationStatus(row, new Date("2026-12-08T11:59:59.999Z"))).toBe(
      "pending",
    );
    expect(getInvitationStatus(row, new Date("2026-12-08T12:00:00Z"))).toBe(
      "expired",
    );
    expect(getInvitationStatus(row, new Date("2026-12-08T12:00:00.001Z"))).toBe(
      "expired",
    );
  });

  it("keeps an accepted invitation accepted past expiry", () => {
    const row = { ...invitation, accepted_at: invitation.created_at };
    expect(getInvitationStatus(row, new Date("2026-12-02T12:00:00Z"))).toBe(
      "accepted",
    );
    expect(getInvitationStatus(row, new Date("2026-12-09T12:00:00Z"))).toBe(
      "accepted",
    );
  });

  it("keeps revoked invitations revoked and supports recording revocation after expiry", () => {
    const beforeExpiry = { ...invitation, revoked_at: invitation.created_at };
    expect(
      getInvitationStatus(beforeExpiry, new Date("2026-12-02T12:00:00Z")),
    ).toBe("revoked");
    const afterExpiry = { ...invitation, revoked_at: "2026-12-09T12:00:00Z" };
    expect(
      getInvitationStatus(afterExpiry, new Date("2026-12-10T12:00:00Z")),
    ).toBe("revoked");
  });

  it("preserves microsecond ordering from PostgreSQL", () => {
    const row = {
      ...invitation,
      created_at: "2026-12-01T12:00:00.000001+00:00",
      expires_at: "2026-12-01T12:00:00.000003Z",
    };
    const accepted = {
      ...row,
      accepted_at: "2026-12-01T13:00:00.000002+01:00",
    };
    expect(invitationSchema.safeParse(accepted).success).toBe(true);
    expect(getInvitationStatus(row, new Date("2026-12-01T12:00:00.000Z"))).toBe(
      "pending",
    );
    expect(getInvitationStatus(row, new Date("2026-12-01T12:00:00.001Z"))).toBe(
      "expired",
    );
  });

  it.each([
    { id: "another tenant" },
    { email: "Counsel@lumen.example" },
    { expires_at: "2026-12-08" },
    { expires_at: "2026-12-08T12:00:00+99:99" },
    { expires_at: "2026-12-08T12:00:00.0000001Z" },
    { expires_at: invitation.created_at },
    { accepted_at: invitation.expires_at },
    { accepted_at: "2026-12-01T11:59:59Z" },
    { revoked_at: "2026-12-01T11:59:59Z" },
    { accepted_at: invitation.created_at, revoked_at: invitation.created_at },
    { accepted_at: undefined },
  ])("rejects invalid stored fields %j", (fields) => {
    expect(
      invitationSchema.safeParse({ ...invitation, ...fields }).success,
    ).toBe(false);
  });

  it("rejects invalid reference dates", () => {
    expect(() =>
      getInvitationStatus(invitation, new Date("invalid")),
    ).toThrow();
  });
});
