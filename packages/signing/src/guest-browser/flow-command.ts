// SPDX-License-Identifier: AGPL-3.0-or-later

import { closed, flowId, uuid } from "./contracts.ts";

const wire =
  /^\{"flowId":"[0-9a-f-]{36}"(,"challengeId":(?:null|"[0-9a-f-]{36}"))?\}$/;
const session = closed({ flowId });
const pending = closed({ flowId, challengeId: uuid.nullable() });

export function readFlowCommandBody(
  route: "open-notice" | "logout",
  body: string,
) {
  // Select the stage from the one exact body shape before inspecting cookies.
  const match = wire.exec(body);
  if (match?.[0] !== body) return undefined;

  const value: unknown = JSON.parse(body);
  if (match[1] === undefined) {
    const parsed = session.safeParse(value);
    if (parsed.success) {
      if (route === "logout") {
        return { command: "session-logout", ...parsed.data } as const;
      }
      return { command: route, ...parsed.data } as const;
    }
  } else if (route === "logout") {
    const parsed = pending.safeParse(value);
    if (parsed.success) return { command: route, ...parsed.data } as const;
  }
}
