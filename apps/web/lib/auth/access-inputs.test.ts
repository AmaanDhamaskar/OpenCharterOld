import { describe, expect, it } from "vitest";
import {
  isAccessApproved,
  parseInvitationForm,
  parseMembershipForm,
} from "./access-inputs";

function accessForm(role: string, scopes: string[]) {
  const form = new FormData();
  form.set("role", role);
  for (const scope of scopes) form.append("workspace_scopes", scope);
  return form;
}

describe("access form inputs", () => {
  it("normalizes recipient email and preserves the approved role and scopes", () => {
    const form = accessForm("counsel", ["legal", "governance"]);
    form.set("email", "  Fictional@Example.test ");
    expect(parseInvitationForm(form)).toMatchObject({
      success: true,
      data: {
        email: "fictional@example.test",
        role: "counsel",
        workspace_scopes: ["legal", "governance"],
      },
    });
  });

  it("rejects guest memberships, duplicate scopes and scopes outside the role's ceiling", () => {
    for (const form of [
      accessForm("guest", []),
      accessForm("counsel", ["legal", "legal"]),
      accessForm("advisor", ["legal"]),
    ]) {
      expect(parseMembershipForm(form).success).toBe(false);
    }
  });

  it("requires exactly one explicit approval", () => {
    const form = accessForm("member", []);
    expect(isAccessApproved(form)).toBe(false);
    form.set("approved", "true");
    expect(isAccessApproved(form)).toBe(false);
    form.set("approved", "yes");
    expect(isAccessApproved(form)).toBe(true);
    form.append("approved", "yes");
    expect(isAccessApproved(form)).toBe(false);
  });
});
