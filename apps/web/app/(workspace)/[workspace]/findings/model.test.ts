import { roleViewSchema } from "@opencharter/core";
import { expect, it } from "vitest";
import {
  dismissalSelection,
  findingWorkspace,
  findingWorkspaces,
  mayDismissFinding,
} from "./model.ts";

it("respects the assigned workspaces and read-only operator roles", () => {
  const admin = roleViewSchema.parse({ role: "admin", workspace_scopes: [] });
  const member = roleViewSchema.parse({
    role: "member",
    workspace_scopes: ["compliance"],
  });
  const counsel = roleViewSchema.parse({
    role: "counsel",
    workspace_scopes: ["equity", "legal"],
  });
  const finance = roleViewSchema.parse({
    role: "finance",
    workspace_scopes: ["equity", "compliance"],
  });
  const advisor = roleViewSchema.parse({
    role: "advisor",
    workspace_scopes: ["fundraising"],
  });
  const guest = roleViewSchema.parse({ role: "guest", workspace_scopes: [] });

  expect(findingWorkspaces(admin)).toEqual(["equity", "compliance"]);
  expect(mayDismissFinding(admin, "equity")).toBe(true);
  expect(findingWorkspaces(member)).toEqual(["compliance"]);
  expect(mayDismissFinding(member, "equity")).toBe(false);
  expect(mayDismissFinding(member, "compliance")).toBe(true);
  expect(findingWorkspaces(counsel)).toEqual(["equity"]);
  expect(mayDismissFinding(counsel, "equity")).toBe(false);
  expect(findingWorkspaces(finance)).toEqual(["equity", "compliance"]);
  expect(mayDismissFinding(finance, "equity")).toBe(false);
  expect(mayDismissFinding(finance, "compliance")).toBe(true);
  expect(findingWorkspaces(advisor)).toEqual([]);
  expect(findingWorkspaces(guest)).toEqual([]);
  expect(findingWorkspace.safeParse("legal").success).toBe(false);
});

it("requires a fixed reason and an exact version for dismissal", () => {
  const input = {
    findingId: "00000000-0000-4000-8000-000000000001",
    version: 2,
    reason: "reviewed",
  };
  expect(dismissalSelection.parse(input)).toEqual(input);
  expect(dismissalSelection.parse({ ...input, reason: "tracked" })).toEqual({
    ...input,
    reason: "tracked",
  });
  for (const reason of ["", "arbitrary text", null, undefined, ["reviewed"]]) {
    expect(dismissalSelection.safeParse({ ...input, reason }).success).toBe(
      false,
    );
  }
  const invalid = [
    { ...input, version: "2" },
    { ...input, version: 0 },
    { ...input, workspace: "compliance" },
  ];
  for (const selection of invalid) {
    expect(dismissalSelection.safeParse(selection).success).toBe(false);
  }
});
