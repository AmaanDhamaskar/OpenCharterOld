import type { Obligation } from "../../../../lib/compliance/operations";
import { z } from "zod";

export const compliancePath = "/compliance";
export const newObligationPath = "/compliance/obligations/new";
export const statusQuery = z.strictObject({
  status: z.enum(["open", "completed"]).optional(),
});
export const detailQuery = z.strictObject({
  mode: z.enum(["edit", "close", "propose"]).optional(),
});

export type StatusFilter = z.output<typeof statusQuery>["status"];
export type DetailMode = z.output<typeof detailQuery>["mode"];
export type ObligationCursor = { dueOn: string; id: string };
export type Owner = { userId: string; label: string };
export type ObligationSummary = Pick<
  Obligation,
  "id" | "title" | "kind" | "cadence" | "due_on" | "status"
> & { owner: string };
export type ObligationPage = {
  items: ObligationSummary[];
  nextCursor: ObligationCursor | null;
};

export const cadences = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

export const statusLabel = { open: "Open", completed: "Completed" };

export function obligationPath(id: string, mode?: DetailMode) {
  const base = `${compliancePath}/obligations/${id}`;
  return mode ? `${base}?mode=${mode}` : base;
}

export function obligationListPath(status: StatusFilter) {
  return status ? `${compliancePath}?status=${status}` : compliancePath;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function displayDate(value: string) {
  return dateFormat.format(new Date(value));
}
