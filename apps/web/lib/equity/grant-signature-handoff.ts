import "server-only";

import type { GrantSignatureHandoff } from "./grant-packet";

export function grantSignatureHandoff(
  request: GrantSignatureHandoff,
): "signing_unavailable" {
  void request;
  // M4 supplies durable signature approval and an atomic authority check.
  return "signing_unavailable";
}
