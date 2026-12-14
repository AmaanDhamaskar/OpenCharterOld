import { expect, test, vi } from "vitest";
import { historyQuery } from "./query";

vi.mock("server-only", () => ({}));

const now = "2026-12-14T08:30:00.123Z";

test("defaults to the request instant with privilege excluded", () => {
  expect(historyQuery({}, now)).toEqual({
    cutoffInput: now,
    cutoff: "2026-12-14T08:30:00.123000Z",
    includePrivileged: false,
  });
});

test("uses the last UTC microsecond of a civil date", () => {
  expect(historyQuery({ cutoff: "2028-02-29" }, now)).toEqual({
    cutoffInput: "2028-02-29",
    cutoff: "2028-02-29T23:59:59.999999Z",
    includePrivileged: false,
  });
});

test("preserves microseconds and accepts an explicit privilege opt-in", () => {
  const cutoff = "2026-12-14T08:30:00.123456+00:00";
  expect(historyQuery({ cutoff, privileged: "1" }, now)).toEqual({
    cutoffInput: cutoff,
    cutoff: "2026-12-14T08:30:00.123456Z",
    includePrivileged: true,
  });
});

test.each([
  { cutoff: "2026-02-29" },
  { cutoff: "0000-01-01" },
  { cutoff: "2026-12-14T08:30:00" },
  { cutoff: "2026-12-14T08:30:00+01:00" },
  { cutoff: "2026-12-14T08:30:00.1234567Z" },
  { cutoff: ["2026-12-14", "2026-12-15"] },
  { privileged: ["1", "1"] },
  { privileged: "true" },
  { eventId: "unselected" },
])("rejects an ambiguous or invalid history query %j", (query) => {
  expect(historyQuery(query, now)).toBeNull();
});
