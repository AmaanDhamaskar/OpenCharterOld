import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HolderInstrumentError } from "./holder-instruments";
import {
  downloadHolderChoice,
  rememberHolderChoices,
} from "./holder-view-choices";

vi.mock("server-only", () => ({}));

function fixture() {
  const workspace = {
    selection: {
      company_id: randomUUID(),
      actor_id: randomUUID(),
      membership_id: randomUUID(),
      membership_updated_at: "2020-01-02T07:08:09.123456+00:00",
    },
    bearer: "fictional bearer",
    expiry: Date.now() + 360_000,
  };
  const choice = randomUUID();
  const bytes = Buffer.from("fictional document");
  const discovery = {
    choices: [choice],
    expiresAt: workspace.expiry,
    download: vi.fn(async () => bytes),
  };
  return { workspace, discovery, choice, bytes };
}

const active = () => new AbortController().signal;

afterEach(() => vi.useRealTimers());

describe("holder page document choices", () => {
  it("binds each choice to its bearer and exact selection", async () => {
    const { workspace, discovery, choice, bytes } = fixture();
    expect(rememberHolderChoices(workspace, discovery)).toEqual([choice]);
    const foreign = {
      ...workspace,
      selection: { ...workspace.selection, company_id: randomUUID() },
    };
    const changedGrant = {
      ...workspace,
      selection: {
        ...workspace.selection,
        membership_updated_at: "2020-01-02T07:08:09.123457+00:00",
      },
    };
    for (const candidate of [
      foreign,
      changedGrant,
      { ...workspace, bearer: "rotated fictional bearer" },
    ]) {
      const denied = await downloadHolderChoice(candidate, choice, active());
      expect(denied.status).toBe("stale");
    }
    const unknown = await downloadHolderChoice(
      workspace,
      randomUUID(),
      active(),
    );
    expect(unknown.status).toBe("stale");
    expect(discovery.download).not.toHaveBeenCalled();
    expect(await downloadHolderChoice(workspace, choice, active())).toEqual({
      status: "authorized",
      bytes,
    });
    expect(discovery.download).toHaveBeenCalledWith(
      workspace.selection,
      choice,
      expect.any(AbortSignal),
    );
  });

  it("distinguishes a verified denial from a transport failure", async () => {
    const { workspace, discovery, choice } = fixture();
    rememberHolderChoices(workspace, discovery);
    discovery.download.mockRejectedValueOnce(
      new HolderInstrumentError("forbidden"),
    );
    expect(await downloadHolderChoice(workspace, choice, active())).toEqual({
      status: "forbidden",
    });
    discovery.download.mockRejectedValueOnce(new Error("fictional outage"));
    expect(await downloadHolderChoice(workspace, choice, active())).toEqual({
      status: "unavailable",
    });
  });

  it("expires at the local limit or the earlier bearer expiry", async () => {
    vi.useFakeTimers();
    const early = fixture();
    early.workspace.expiry = Date.now() + 1000;
    rememberHolderChoices(early.workspace, early.discovery);
    vi.advanceTimersByTime(1000);
    const expired = await downloadHolderChoice(
      early.workspace,
      early.choice,
      active(),
    );
    expect(expired.status).toBe("stale");

    const late = fixture();
    rememberHolderChoices(late.workspace, late.discovery);
    vi.advanceTimersByTime(300_000);
    const lapsed = await downloadHolderChoice(
      late.workspace,
      late.choice,
      active(),
    );
    expect(lapsed.status).toBe("stale");
  });

  it("bounds discoveries across users", async () => {
    const first = fixture();
    rememberHolderChoices(first.workspace, first.discovery);
    for (let count = 0; count < 8; count++) {
      const next = fixture();
      rememberHolderChoices(next.workspace, next.discovery);
    }
    const evicted = await downloadHolderChoice(
      first.workspace,
      first.choice,
      active(),
    );
    expect(evicted.status).toBe("stale");
  });

  it("discards delivery when the discovery is replaced", async () => {
    const { workspace, discovery, choice, bytes } = fixture();
    const replacement = fixture().discovery;
    discovery.download.mockImplementation(async () => {
      rememberHolderChoices(workspace, replacement);
      return bytes;
    });
    rememberHolderChoices(workspace, discovery);

    const replaced = await downloadHolderChoice(workspace, choice, active());
    expect(replaced.status).toBe("stale");
    expect(bytes.every((byte) => byte === 0)).toBe(true);
  });
});
