import { roleViewSchema } from "@opencharter/core";
import { describe, expect, it } from "vitest";
import {
  canOpenCompanyPage,
  getWorkspaceNavigation,
  getWorkspaceScope,
} from "./routes";

describe("workspace route policy", () => {
  it("recognizes only exact workspace segments", () => {
    expect(getWorkspaceScope("equity")).toBe("equity");
    for (const segment of ["", "Equity", "legal/privileged", "toString"]) {
      expect(getWorkspaceScope(segment)).toBeNull();
    }
  });

  it("requires both record scope for the vault and an administrator for settings", () => {
    const member = roleViewSchema.parse({
      role: "member",
      workspace_scopes: ["record", "legal"],
    });
    expect(canOpenCompanyPage(member, "vault")).toBe(true);
    expect(canOpenCompanyPage(member, "settings")).toBe(false);
    expect(canOpenCompanyPage(member, "privileged")).toBe(false);
  });

  it("does not give counsel access to privileged legal without legal scope", () => {
    const counsel = roleViewSchema.parse({
      role: "counsel",
      workspace_scopes: ["equity", "fundraising"],
    });
    expect(
      getWorkspaceNavigation(counsel, true).flatMap(({ items }) => items),
    ).toEqual([
      { label: "Inbox", href: "/inbox" },
      { label: "Equity", href: "/equity" },
      { label: "Fundraising", href: "/fundraising" },
      { label: "My holdings", href: "/holdings" },
    ]);

    const legalCounsel = roleViewSchema.parse({
      role: "counsel",
      workspace_scopes: ["legal"],
    });
    expect(canOpenCompanyPage(legalCounsel, "privileged")).toBe(true);
  });

  it("gives administrators all company routes and no company routes to guests", () => {
    const admin = roleViewSchema.parse({ role: "admin", workspace_scopes: [] });
    const guest = roleViewSchema.parse({ role: "guest", workspace_scopes: [] });
    expect(
      getWorkspaceNavigation(admin, true).flatMap(({ items }) => items),
    ).toHaveLength(11);
    expect(getWorkspaceNavigation(guest, false)).toEqual([]);
    expect(getWorkspaceNavigation(guest, true)).toEqual([]);
  });

  it("offers the holder route to signed-in members without Equity scope", () => {
    const member = roleViewSchema.parse({
      role: "member",
      workspace_scopes: [],
    });
    expect(
      getWorkspaceNavigation(member, true).flatMap(({ items }) => items),
    ).toEqual([
      { label: "Inbox", href: "/inbox" },
      { label: "My holdings", href: "/holdings" },
    ]);
    expect(
      getWorkspaceNavigation(member, false).flatMap(({ items }) => items),
    ).toEqual([{ label: "Inbox", href: "/inbox" }]);
  });
});
