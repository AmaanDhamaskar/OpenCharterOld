import { describe, expect, it, vi } from "vitest";
import { buildEquitySetupProposal } from "../../../../lib/equity/setup-builders";
import { readSetupInput } from "./setup-input";

vi.mock("server-only", () => ({}));

function fields(entries: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(entries)) form.set(key, value);
  return form;
}

describe("Equity setup form input", () => {
  it("validates the optional OCF formation subdivision code", () => {
    const form = fields({
      name: "Fictional Issuer",
      date: "2026-01-01",
      country: "US",
      subdivision: "",
    });
    expect(readSetupInput("issuer", form).record).not.toHaveProperty(
      "country_subdivision_of_formation",
    );

    for (const code of ["California", "ca", "B-2"]) {
      form.set("subdivision", code);
      expect(() => readSetupInput("issuer", form)).toThrow(
        expect.objectContaining({ field: "subdivision" }),
      );
    }

    form.set("subdivision", "A12");
    expect(readSetupInput("issuer", form).record).toMatchObject({
      country_subdivision_of_formation: "A12",
    });
  });

  it("preserves exact decimal strings for a class authorization", () => {
    const form = fields({
      stockClass: "class-selection",
      date: "2026-01-02",
      authorized: "+9007199254740993.0000000001",
      boardDate: "",
      stockholderDate: "",
    });
    const importedId = ` Fictional café ${"x".repeat(140)}\t`;
    const classes = new Map([["class-selection", importedId]]);
    expect(
      readSetupInput("class-authorization", form, undefined, classes).record,
    ).toMatchObject({
      object_type: "TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT",
      stock_class_id: importedId,
      new_shares_authorized: "+9007199254740993.0000000001",
    });
    form.append("stockClass", "second-class");
    expect(() =>
      readSetupInput("class-authorization", form, undefined, classes),
    ).toThrow();
  });

  it("requires a separate verified selection for a directory profile", () => {
    const profileId = "30000000-0000-4000-8000-000000000002";
    const profileVersion = "2026-01-01T12:00:00+00:00";
    const form = fields({ source: "person", profileId, profileVersion });
    const { record, profile } = readSetupInput("stakeholder", form);
    expect(record).toMatchObject({
      object_type: "STAKEHOLDER",
      stakeholder_type: "INDIVIDUAL",
    });
    expect(profile).toEqual({
      id: profileId,
      updatedAt: profileVersion,
      kind: "person",
    });
    form.set("profileId", "invalid-profile");
    expect(() => readSetupInput("stakeholder", form)).toThrow();
  });

  it("builds official daily vesting terms with a cliff", () => {
    const companyId = "30000000-0000-4000-8000-000000000001";
    const ledger = {
      snapshot: { companyId, revision: "0", objects: [] },
      selection: {
        companyId,
        userId: "30000000-0000-4000-8000-000000000002",
        membershipId: "30000000-0000-4000-8000-000000000003",
        membershipUpdatedAt: "2026-01-01T12:00:00+00:00",
        role: "admin" as const,
        workspaceScopes: [],
        revision: "0",
      },
    };
    const issuer = readSetupInput(
      "issuer",
      fields({
        name: "Fictional Issuer",
        date: "2026-01-01",
        country: "US",
      }),
    ).record;
    const terms = readSetupInput(
      "stock-vesting",
      fields({
        name: "Fictional terms",
        description: "Vests in four installments",
        allocation: "CUMULATIVE_ROUND_DOWN",
        period: "1",
        occurrences: "4",
        unit: "DAYS",
        cliffInstallment: "2",
      }),
    ).record;
    const result = buildEquitySetupProposal(ledger, [issuer, terms]);
    expect(JSON.parse(new TextDecoder().decode(result.bytes))).toEqual([
      issuer,
      terms,
    ]);
  });

  it("rejects unsupported periods and incomplete cliffs", () => {
    const stock = fields({
      name: "Fictional terms",
      description: "Vests in four installments",
      allocation: "CUMULATIVE_ROUND_DOWN",
      period: "1",
      occurrences: "4",
      unit: "YEARS",
    });
    expect(() => readSetupInput("stock-vesting", stock)).toThrow(
      expect.objectContaining({ field: "unit" }),
    );
    stock.set("unit", "DAYS");
    stock.set("cliffInstallment", "5");
    expect(() => readSetupInput("stock-vesting", stock)).toThrow(
      expect.objectContaining({
        field: "cliffInstallment",
        message:
          "The cliff installment cannot exceed the number of installments.",
      }),
    );

    const options = fields({
      name: "Fictional option template",
      occurrences: "4",
      period: "1",
      unit: "YEARS",
      cliffLength: "1",
      cliffPercentage: "0.2500",
    });
    expect(() => readSetupInput("option-vesting", options)).toThrow();
    options.set("cliffUnit", "YEARS");
    expect(readSetupInput("option-vesting", options).record).toMatchObject({
      statements: [{ schedule: { cliff: { percentage: "0.2500" } } }],
    });
  });
});
