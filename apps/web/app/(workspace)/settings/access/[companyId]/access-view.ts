import { z } from "zod";
import { membershipTimestampSchema } from "../../../../../lib/auth/access-inputs";

export const rowId = z.guid().refine((id) => id === id.toLowerCase());

export const utcPositionTimestamp = membershipTimestampSchema.transform(
  (value, ctx) => {
    const match =
      /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(?:Z|\+00:00)$/u.exec(
        value,
      );
    if (!match || value.startsWith("0000-")) {
      ctx.issues.push({
        code: "custom",
        input: value,
        message: "Expected UTC",
      });
      return z.NEVER;
    }
    return `${match[1]}.${(match[2] ?? "").padEnd(6, "0")}Z`;
  },
);

const direction = z.enum(["next", "previous"]);
export type Cursor<Position> = {
  direction: z.output<typeof direction>;
  position: Position;
};

const memberCursor = z
  .string()
  .max(45)
  .transform((value) => value.split("~"))
  .pipe(z.tuple([direction, rowId]))
  .transform(([direction, position]) => ({ direction, position }));
const invitationCursor = z
  .string()
  .max(80)
  .transform((value) => value.split("~"))
  .pipe(z.tuple([direction, rowId, utcPositionTimestamp]))
  .transform(([direction, id, createdAt]) => ({
    direction,
    position: { id, createdAt },
  }));

export type AccessView = {
  members?: z.output<typeof memberCursor>;
  invitations?: z.output<typeof invitationCursor>;
};
export type AccessList = keyof AccessView;

export function parseAccessView(input: Record<string, unknown>) {
  return {
    members: memberCursor.optional().safeParse(input.members),
    invitations: invitationCursor.optional().safeParse(input.invitations),
  };
}

export function accessViewParams(view: AccessView) {
  const search = new URLSearchParams();
  const { members, invitations } = view;
  if (members)
    search.set("members", `${members.direction}~${members.position}`);
  if (invitations) {
    const { direction, position } = invitations;
    search.set(
      "invitations",
      `${direction}~${position.id}~${position.createdAt}`,
    );
  }
  return search;
}

export function accessHref(
  companyId: string,
  view: AccessView,
  notice?: string,
) {
  const search = accessViewParams(view);
  if (notice) search.set("notice", notice);
  const query = search.toString();
  return `/settings/access/${companyId}${query ? `?${query}` : ""}`;
}
