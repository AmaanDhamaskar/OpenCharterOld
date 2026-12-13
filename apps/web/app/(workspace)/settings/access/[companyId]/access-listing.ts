import "server-only";

import {
  invitationSchema,
  membershipRoleSchema,
  workspaceScopesSchema,
} from "@opencharter/core";
import { z } from "zod";
import { membershipTimestampSchema } from "../../../../../lib/auth/access-inputs";
import type { createSessionClient } from "../../../../../lib/auth/supabase";
import {
  rowId,
  utcPositionTimestamp,
  type AccessView,
  type Cursor,
} from "./access-view";

export const accessPageSize = 20;
type Client = NonNullable<Awaited<ReturnType<typeof createSessionClient>>>;
type Response = { data: unknown; error: unknown };

const member = z.object({
  id: rowId,
  user_id: z.guid(),
  email: z.string().nullable(),
  role: membershipRoleSchema,
  workspace_scopes: workspaceScopesSchema,
  updated_at: membershipTimestampSchema,
});
const invitation = invitationSchema.safeExtend({
  id: rowId,
  created_at: utcPositionTimestamp,
});

function compareText(left: string, right: string) {
  if (left < right) return -1;
  return left === right ? 0 : 1;
}

async function readPage<Row, Position>({
  cursor,
  compare,
  positionOf,
  schema,
  request,
}: {
  cursor?: Cursor<Position>;
  compare: (left: Position, right: Position) => number;
  positionOf: (row: Row) => Position;
  schema: z.ZodType<Row>;
  request: (
    edge: Position | undefined,
    backwards: boolean,
    limit: number,
  ) => PromiseLike<Response>;
}) {
  async function read(
    edge: Position | undefined,
    backwards: boolean,
    limit: number,
  ) {
    const { data, error } = await request(edge, backwards, limit);
    const result = z.array(schema).max(limit).safeParse(data);
    if (error || !result.success)
      throw new Error("Could not load company access");
    for (const row of result.data) {
      const position = positionOf(row);
      if (
        edge !== undefined &&
        compare(position, edge) * (backwards ? -1 : 1) <= 0
      ) {
        throw new Error("Could not load company access");
      }
      edge = position;
    }
    return { rows: result.data, edge };
  }

  const backwards = cursor?.direction === "previous";
  let edge = cursor?.position;
  const rows: Row[] = [];
  // A short response may be the Data API cap. Continue from its last row until
  // we have a lookahead row or an empty response confirms the end.
  while (rows.length <= accessPageSize) {
    const batch = await read(edge, backwards, accessPageSize + 1 - rows.length);
    if (!batch.rows.length) break;
    rows.push(...batch.rows);
    edge = batch.edge;
  }

  const items = rows.slice(0, accessPageSize);
  if (backwards) items.reverse();
  const first = items.at(0);
  const last = items.at(-1);
  if (first === undefined || last === undefined) return { items };

  const firstPosition = positionOf(first);
  const lastPosition = positionOf(last);
  const moreInDirection = rows.length > accessPageSize;
  const moreInOtherDirection =
    cursor !== undefined &&
    (await read(backwards ? lastPosition : firstPosition, !backwards, 1)).rows
      .length > 0;
  return {
    items,
    previous: (backwards ? moreInDirection : moreInOtherDirection)
      ? ({ direction: "previous", position: firstPosition } as const)
      : undefined,
    next: (backwards ? moreInOtherDirection : moreInDirection)
      ? ({ direction: "next", position: lastPosition } as const)
      : undefined,
  };
}

export function listMembers(
  client: Client,
  companyId: string,
  cursor?: AccessView["members"],
) {
  return readPage({
    cursor,
    compare: compareText,
    positionOf: (row) => row.id,
    schema: member,
    request(edge, backwards, limit) {
      const query = client
        .rpc("list_company_membership_access", { p_company_id: companyId })
        .select("id,user_id,email,role,workspace_scopes,updated_at")
        .setHeader("Prefer", "timezone=UTC")
        .order("id", { ascending: !backwards })
        .limit(limit);
      return edge === undefined
        ? query
        : backwards
          ? query.lt("id", edge)
          : query.gt("id", edge);
    },
  });
}

export function listInvitations(
  client: Client,
  companyId: string,
  cursor?: AccessView["invitations"],
) {
  return readPage({
    cursor,
    compare: (left, right) =>
      compareText(right.createdAt, left.createdAt) ||
      compareText(right.id, left.id),
    positionOf: (row) => ({ id: row.id, createdAt: row.created_at }),
    schema: invitation.refine((row) => row.company_id === companyId),
    request(edge, backwards, limit) {
      const query = client
        .from("invitations")
        .select(
          "id,company_id,email,role,workspace_scopes,created_at,updated_at,created_by,expires_at,accepted_at,revoked_at",
        )
        .eq("company_id", companyId)
        .setHeader("Prefer", "timezone=UTC")
        .order("created_at", { ascending: backwards })
        .order("id", { ascending: backwards })
        .limit(limit);
      if (!edge) return query;
      const { id, createdAt } = edge;
      const op = backwards ? "gt" : "lt";
      return query.or(
        `created_at.${op}.${createdAt},and(created_at.eq.${createdAt},id.${op}.${id})`,
      );
    },
  });
}

export async function stillCompanyAdmin(
  client: Client,
  companyId: string,
  userId: string,
) {
  const { data, error } = await client
    .from("memberships")
    .select("role")
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not load company access");
  return data?.role === "admin";
}
