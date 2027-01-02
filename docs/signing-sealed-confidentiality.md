# Sealed PDF confidentiality exit test

M4’s confidentiality assertion compares what an authorized browser opens with
what an isolated deployment can recover from its database and master key.
Run the synthetic check on Linux with Node 24, the frozen workspace dependencies,
the pinned Chromium browser and the same pinned PostgreSQL image used by the
database race suite.

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
python3 .github/ci/prepare_race_image.py
bash scripts/db/signing-sealed-confidentiality.sh
```

The runner starts a disposable PostgreSQL container with no network or published
ports, uses the local Docker socket, applies migrations through T241 and
removes the container and its volumes at exit. The separate broker listens
only on loopback. It starts closed. The controller supplies synthetic
authenticated observations and exercises the private server setting. The
same intake policy runs in the initiating browser before reading content
and at the broker before reading or storing ciphertext. The runner uses
local services and keeps fixture diagnostics in memory.

## What the test proves

- Missing and invalid configuration, a selection with the setting off,
  an enabled setting without a selection, and missing release qualification
  each close intake. A valid edit before the first admission invalidates the
  choice for the original draft. Revoking authority or editing the selected plan
  after admission blocks the upload before the broker reads the body. A valid
  T16 review for a different source version cannot admit the T71 artifacts.
  The browser and broker reject a retired attempt after replacement, even when
  both attempts use the same artifact slots. With an admitted broker plan, the
  browser also rejects revoked authority, a crossed review scope and a valid
  edit before invoking the content callback. The broker consumes preflight
  once and binds it and the ciphertext upload to the initiating page.
  Refreshed observations, concurrent requests and a page reload cannot
  reopen the attempt. A new selection on the reloaded page allows one
  content read and upload. Admission tests reject repeated source versions,
  UUID aliases within a category and every T71 per-row ID collision after
  normalization. The broker rejects further uploads after commit before
  reading their bodies. The full database and request inventories cover the
  denied operations and the authorized control.

- An initiating Chromium context uses the production T08/T20 Web Crypto
  helpers and T69 framing to encrypt a synthetic marked PDF twice, for its
  original and normalized review artifacts. A fresh 256-bit passphrase is
  generated independently of the service’s random 256-bit master key and
  supplied out of band by the test controller. Only the public parameter record,
  artifact references and opaque frames cross to the broker.
- PostgreSQL commits the exact original and rendition frames in T71 private
  storage with separate resource and ciphertext version IDs, the original’s
  upload ID, the expected review, slot and source version, and full-frame
  digests. The real complete-set check rejects the incomplete review. The
  test compares each committed frame and digest with its exact upload.
- The test controller supplies the authorized original and rendition bindings
  independently of the stored receipts. A fresh receiving Chromium context
  requires one receipt for each binding and rejects duplicated receipts.
  It verifies the committed digests and opens each exact version. Both opens
  recover the marked PDF. Wrong passphrase, document slot and review context
  fail authentication. Mutated bytes fail the stored digest. Crossed slot
  and version requests return no bytes.
- The independent deployment master key unwraps the persisted standard
  company and envelope keys and opens the exact standard rendition. The
  sealed lookup has no key references. The valid standard wraps also fail
  when opened using the sealed tenant and envelope bindings. The real T241
  output descriptor rejects plaintext type for the sealed rendition. The
  application roles lack direct SELECT grants on the populated private
  envelope, review and PDF records.
- The broker records every inbound request in memory, including navigation,
  modules and rejected paths. The fixture verifies the allowed methods,
  paths, headers and payloads, including each authorized and denied artifact
  request. Separate probes show that the broker records and refuses
  unexpected traffic. The request inventory is scanned for the marked
  plaintext and passphrase representations used by the transport.
- A database snapshot taken after standard storage and tenant setup precedes
  the sealed upload. The final snapshot covers all application tables,
  including the standard tenant and records without a company ID. It allows
  only the exact sealed envelope, review, document and two frame records.
  Reversible changes confirm the comparison catches edits to the standard
  tenant and additions to unscoped metadata. The test scans the final rows
  for the marked plaintext and passphrase and checks that Vault documents
  and versions, extraction jobs and results, and Agent runs and history
  events remain empty. Vault versions and extraction results supply inputs
  to search and offline semantic ranking. The fixture has no separate
  embeddings index.
- Both ephemeral Chromium contexts check cookies, local and session storage,
  IndexedDB, caches and the URL. The runner emits only fixed phase results
  and discards raw process output.

## Demonstration limits

The fixture authorizes a synthetic review through a single, scoped and
expiring administrator selection, independently supplied live observations,
the T16 common document grant validator and the T71 complete-set check. The fixture’s loopback broker
stands in for the guest session, transport authorization and release commit.
T241’s descriptor check complements the separate committed receipt and journal
suite. This example uses an unlinked review. T65 consent-source bindings, T97
private field submissions and deployment authorization have their own tests.

The storage result covers the private database and request path used here.
Deployment logs, external object stores, production search or Agent services,
the packaged credentialless iframe and the full deployed browser bundle are
outside this fixture. The actual deployment keeps sealed mode off pending its
activation and trust checks. Candidate approval, final sealing, issuer
publication, verification and production release qualification remain separate
gates. A deployment that changes the browser code can change what it does
with a passphrase. These synthetic results apply to the code and paths tested.

The fixture uses the existing AGPL-3.0-or-later code and installed tools. It
adds no dependency, licence or migration. The private runtime setting
defaults to off. See [sealed intake configuration](signing.md#sealed-mode).
