import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EquityDashboard } from "../../app/(workspace)/equity/dashboard";
import { dashboardFixture } from "../../e2e/equity-dashboard-fixture";
import {
  equityDashboardDate,
  readCompanyAuthorizations,
  readEquityDashboard,
} from "./dashboard";
import { EquityLedgerReadError } from "./ledger-read";

const {
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
  readBoundEquityLedger,
  readBoundEquityLedgerWithEvidence,
} = vi.hoisted(() => ({
  getDefaultCompanyId: vi.fn(),
  getSessionMembership: vi.fn(),
  getSessionUser: vi.fn(),
  readBoundEquityLedger: vi.fn(),
  readBoundEquityLedgerWithEvidence: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../auth/session", () => ({
  getDefaultCompanyId,
  getSessionMembership,
  getSessionUser,
}));
vi.mock("./private-view-request", () => ({
  allowsPrivateViewOpen: () => Promise.resolve(true),
}));
vi.mock("./ledger-read", async () => {
  const { EquityLedgerReadError } =
    await import("@opencharter/core/server/equity-ledger");
  return {
    EquityLedgerReadError,
    readBoundEquityLedger,
    readBoundEquityLedgerWithEvidence,
  };
});

const companyId = "a0000000-0000-4000-8000-000000000001";
const userId = "a0000000-0000-4000-8000-000000000002";
const objects = dashboardFixture.objects.map((payload, position) => ({
  id: `b0000000-0000-4000-8000-${String(position).padStart(12, "0")}`,
  company_id: companyId,
  ocf_id: payload.id,
  object_type: payload.object_type,
  ledger_revision: "1",
  position: position + 1,
  source: "native",
  payload,
}));
const document = {
  document_id: "c0000000-0000-4000-8000-000000000001",
  document_version_id: "c0000000-0000-4000-8000-000000000002",
};
const postedEvidence = objects
  .filter(({ object_type }) => object_type === "TX_STOCK_ISSUANCE")
  .map(({ id, ocf_id }, index) => ({
    transaction_id: ocf_id,
    transaction_row_id: id,
    instrument: index === 0 ? document : null,
    consent: null,
  }));
const snapshot = { companyId, revision: "1", objects, postedEvidence };
const selection = {
  role: "finance",
  workspaceScopes: ["equity"],
  revision: "1",
};

beforeEach(() => {
  vi.resetAllMocks();
  getDefaultCompanyId.mockResolvedValue(companyId);
  getSessionMembership.mockResolvedValue({
    role: "finance",
    workspace_scopes: ["equity"],
  });
  getSessionUser.mockResolvedValue({ id: userId, is_anonymous: false });
  readBoundEquityLedger.mockResolvedValue({ snapshot, selection });
  readBoundEquityLedgerWithEvidence.mockResolvedValue({ snapshot, selection });
});

describe("Equity dashboard", () => {
  it("defaults to UTC and rejects invalid and repeated dates", () => {
    const now = new Date("2024-03-01T00:01:00Z");
    expect(equityDashboardDate({}, now)).toEqual({
      asOf: "2024-03-01",
      invalid: false,
    });
    const leapDay = equityDashboardDate({ asOf: "2024-02-29" }, now);
    expect(leapDay.invalid).toBe(false);
    const invalidDates = [
      "2023-02-29",
      ["2024-02-29", "2024-02-28"],
      "0000-01-01",
    ];
    for (const asOf of invalidDates) {
      expect(equityDashboardDate({ asOf }, now).invalid).toBe(true);
    }
  });

  it("resolves the UTC cutoff separately for every authorized open", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2020-01-02T23:59:59Z"));
      const shell = EquityDashboard({ companyId });
      const { openAction } = shell.props.children[1].props as {
        openAction: (search: string) => Promise<ReactNode>;
      };
      const before = renderToStaticMarkup(await openAction(""));
      expect(before).toContain('value="2020-01-02"');
      expect(before).not.toContain(dashboardFixture.issuanceB.id);

      vi.setSystemTime(new Date("2020-01-03T00:00:01Z"));
      const restored = renderToStaticMarkup(await openAction(""));
      expect(restored).toContain('value="2020-01-03"');
      expect(restored).toContain(dashboardFixture.issuanceB.id);

      const dated = renderToStaticMarkup(await openAction("asOf=2020-01-02"));
      expect(dated).toContain('value="2020-01-02"');
      expect(dated).not.toContain(dashboardFixture.issuanceB.id);
      expect(readBoundEquityLedgerWithEvidence).toHaveBeenCalledTimes(3);

      const invalid = renderToStaticMarkup(
        await openAction("asOf=2020-01-02&asOf=2020-01-03"),
      );
      expect(invalid).toContain("Choose a valid as-of date.");
      expect(readBoundEquityLedgerWithEvidence).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses a bound evidence read for dated amounts and links", async () => {
    const result = await readEquityDashboard(companyId, "2020-01-02");
    expect(readBoundEquityLedgerWithEvidence).toHaveBeenCalledExactlyOnceWith(
      { mode: "initial", companyId, userId },
      decodeProposalJsonBytes,
    );
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.permissions.canApproveLedgerChange).toBe(false);
    expect(result.table.issued.totalShares).toBe("60");
    expect(result.evidence).toEqual([
      { ...postedEvidence[0], date: "2020-01-02" },
    ]);
    expect(result.checks.findings.map(({ code }) => code)).toContain(
      "corporate_consent_missing",
    );
    expect(result.checks.findings.map(({ code }) => code)).not.toContain(
      "instrument_evidence_missing",
    );
    const later = await readEquityDashboard(companyId, "2020-01-03");
    expect(later.status).toBe("ready");
    if (later.status !== "ready") return;
    expect(later.table.issued.totalShares).toBe("80");
    expect(later.checks.findings.map(({ code }) => code)).toContain(
      "instrument_evidence_missing",
    );
  });

  it("withholds data after a denied read or incomplete evidence", async () => {
    readBoundEquityLedgerWithEvidence.mockRejectedValueOnce(
      new EquityLedgerReadError("forbidden"),
    );
    expect(await readEquityDashboard(companyId, "2020-01-02")).toEqual({
      status: "unavailable",
    });
    readBoundEquityLedgerWithEvidence.mockResolvedValueOnce({
      selection,
      snapshot: { ...snapshot, postedEvidence: postedEvidence.slice(0, 1) },
    });
    expect(await readEquityDashboard(companyId, "2020-01-02")).toEqual({
      status: "unavailable",
    });
  });

  it("returns live admin permission for an empty ledger", async () => {
    readBoundEquityLedgerWithEvidence.mockResolvedValueOnce({
      selection: { role: "admin", workspaceScopes: [], revision: "0" },
      snapshot: { companyId, revision: "0", objects: [], postedEvidence: [] },
    });
    expect(await readEquityDashboard(companyId, "2020-01-02")).toMatchObject({
      status: "empty",
      permissions: { canApproveLedgerChange: true },
      revision: "0",
    });
  });

  it("requires a current bound read for class authorizations", async () => {
    const classes = await readCompanyAuthorizations(companyId, "2020-01-03");
    expect(classes?.map(({ authorization }) => authorization)).toMatchObject([
      { kind: "limited", shares: "100" },
      { kind: "limited", shares: "200" },
    ]);
    readBoundEquityLedger.mockRejectedValueOnce(
      new EquityLedgerReadError("forbidden"),
    );
    expect(
      await readCompanyAuthorizations(companyId, "2020-01-03"),
    ).toBeUndefined();
    getSessionUser.mockResolvedValueOnce({ id: userId, is_anonymous: true });
    readBoundEquityLedger.mockClear();
    expect(
      await readCompanyAuthorizations(companyId, "2020-01-03"),
    ).toBeUndefined();
    expect(readBoundEquityLedger).not.toHaveBeenCalled();
  });
});
