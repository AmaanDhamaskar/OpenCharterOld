# Signing address provenance

The internal Node selector in `packages/signing/src/signing-ingress.ts`
returns the [T15 private signing evidence](decisions/0035-signing-metadata.md)
projection for the request that records a signature. The trusted server
adapter sets the transport path from independently verified connection
state before calling the selector. Request bodies, forwarding or identity
headers, guest data, model output and viewer analytics cannot set that path.

- `direct` takes the actual client socket peer as a bare address from the
  server transport. Ignore all forwarding claims. The result is `direct`
  with that address.
- `authenticated-ingress` takes the list of distinct occurrences of one
  dedicated private address field on the authenticated ingress-to-broker
  hop. The result is `trusted-proxy` with the single observed address.
- `unavailable` covers absent, ambiguous, unauthenticated or unsupported
  peer information. The result is `unavailable` with a null address
  regardless of any supplied value.

The first configured ingress takes the address from its client socket or
an independently authenticated upstream whose observation it has qualified.
It strips incoming forwarding, identity and authorization headers,
including every client-supplied copy of the dedicated address field, and
replaces the address field with one bare observed address when available.
The broker authenticates the ingress independently of any HTTP field and
accepts the address field only on that configured hop. Preserve the actual
field occurrence count. For example, Node
[`headersDistinct`](https://nodejs.org/docs/latest-v24.x/api/http.html#messageheadersdistinct)
preserves duplicates as separate values. A collapsed or overwritten map
that has lost duplicate information cannot supply the observation.

The selector accepts at most 45 ASCII characters matching a bare IPv4 or
IPv6 literal. It preserves the observed spelling. Missing, duplicate
(including identical), combined, malformed and oversized values produce
`unavailable` with a null address. Whitespace, address lists, brackets,
ports and IPv6 zones are rejected as supplied. Send address-only values
from the transport. An endpoint string can be ambiguous with a valid
IPv6 address. A failed ingress check never falls back to the proxy's
socket address as a direct client observation.

In both [deployment profiles](signing-deployment.md), signing paths go
through the first configured ingress to the dedicated broker. The broker
binds the selected projection to the same signing request and carries it
only to the authorized private lane over its independently authenticated
mTLS route. Use the configured peer identity, server name and deployment
CA for that private lane. The worker authenticates the broker and resolves
the exact request and signer scope. Its socket peer identifies the broker.
Use the broker's scoped observation for the signer. A platform request
without verified client peer information or a trusted ingress uses the
unavailable path. Vercel forwarding fields supply no signing evidence,
and existing signing deployment admission gates continue to apply.

## Storage and disclosure

Disclose the use of the signer identity, time and available address as
private evidence, authorized recipients and the retention rule before
electronic consent. Apply the [signing notices](signing.md#guest-credentials-and-evidence-privacy)
in standard and sealed mode, including when optional viewer tracking is off.
Seal exactly the selected projection, including unavailability, with
the T15 helper and independently resolved company key and context. Record
it atomically with the exact signature following the
[T43 address evidence contract](signing-address-evidence.md#record-the-signature-and-its-evidence-together).
The sealed document key and content remain within the browser boundary.

Check current authority and commit the scoped sensitive-access audit
before opening or disclosing the projection. Keep addresses, headers
and private metadata out of diagnostics, public journal output and shared
PDFs. Retain evidence under the disclosed signing records policy and
applicable holds. [Audited disposal](signing-address-evidence.md#retention-and-disposal)
preserves opaque journal references and is independent of guest expiry
and viewer analytics.

The selector uses the existing Node and metadata validation and adds no
runtime settings, dependencies, licences or package exports. Ingress
authentication, duplicate-preserving extraction and proxy configuration
belong to the deployment adapter and require operator qualification.
