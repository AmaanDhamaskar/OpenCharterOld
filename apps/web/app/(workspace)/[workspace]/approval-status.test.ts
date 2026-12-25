import { expect, it } from "vitest";
import { approvalStatus } from "./approval-status";

it("allows receipt checks through expiry until execution is confirmed", () => {
  expect(approvalStatus.approved).toEqual({
    text: "Approval recorded. Execution is unconfirmed.",
    canCheck: true,
  });
  expect(approvalStatus.expired).toEqual({
    text: "The approval window expired. Execution is unconfirmed.",
    canCheck: true,
  });
  expect(approvalStatus.executed).toEqual({
    text: "Execution confirmed. The obligation was completed.",
    canCheck: false,
  });
});
