import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  it("only the original bearer and exact selection can use a choice", async () => {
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
      expect(await downloadHolderChoice(candidate, choice, active())).toBeNull();
    }
    expect(
      await downloadHolderChoice(workspace, randomUUID(), active()),
    ).toBeNull();
    expect(discovery.download).not.toHaveBeenCalled();
    expect(await downloadHolderChoice(workspace, choice, active())).toBe(bytes);
    expect(discovery.download).toHaveBeenCalledWith(
      workspace.selection,
      choice,
      expect.any(AbortSignal),
    );
  });

  it("expires at the local limit or the earlier bearer expiry", async () => {
    vi.useFakeTimers();
    const early = fixture();
    early.workspace.expiry = Date.now() + 1000;
    rememberHolderChoices(early.workspace, early.discovery);
    vi.advanceTimersByTime(1000);
    expect(
      await downloadHolderChoice(early.workspace, early.choice, active()),
    ).toBeNull();

    const late = fixture();
    rememberHolderChoices(late.workspace, late.discovery);
    vi.advanceTimersByTime(300_000);
    expect(
      await downloadHolderChoice(late.workspace, late.choice, active()),
    ).toBeNull();
  });

  it("bounds discoveries across users", async () => {
    const first = fixture();
    rememberHolderChoices(first.workspace, first.discovery);
    for (let count = 0; count < 8; count++) {
      const next = fixture();
      rememberHolderChoices(next.workspace, next.discovery);
    }
    expect(
      await downloadHolderChoice(first.workspace, first.choice, active()),
    ).toBeNull();
  });

  it("discards in-flight bytes if a reload replaces the discovery", async () => {
    const { workspace, discovery, choice, bytes } = fixture();
    const replacement = fixture().discovery;
    discovery.download.mockImplementation(async () => {
      rememberHolderChoices(workspace, replacement);
      return bytes;
    });
    rememberHolderChoices(workspace, discovery);

    expect(await downloadHolderChoice(workspace, choice, active())).toBeNull();
    expect(bytes.every((byte) => byte === 0)).toBe(true);
  });
});
