import "server-only";

import { headers } from "next/headers";

export async function allowsPrivateViewOpen() {
  const request = await headers();
  return (
    request.get("sec-fetch-site") === "same-origin" &&
    !request.has("next-router-prefetch") &&
    !request.has("next-router-segment-prefetch") &&
    !request.has("purpose") &&
    !request.has("sec-purpose")
  );
}
