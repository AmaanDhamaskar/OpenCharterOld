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
only on loopback. It starts closed and accepts uploads and reads only after
the test controller enables the fixture. There are no deployment settings,
external services, model calls, browser captures or persisted fixture logs.

## What the test proves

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
- A fresh receiving Chromium context retrieves committed metadata separately
  from the binary frame and verifies the authoritative digest before opening
  the bytes. Both opens recover the exact marked PDF. Wrong passphrase,
  document slot and review context fail authentication. Mutated bytes fail
  the stored digest. Crossed slot and version requests return no bytes.
- The independent deployment master key unwraps the persisted standard
  company and envelope keys and opens the exact standard rendition. Sealed
  rows contain neither key references nor a wrap for that path. The fixture
  checks the real T241 output descriptor rejects plaintext type for the
  sealed rendition. The application roles lack direct SELECT grants on the
  populated private envelope, review and PDF records.
- The test scans the observed HTTP API requests and tenant-scoped database
  rows in memory for sealed plaintext and passphrase material, including
  the representations used by the transport and database. The database
  inventory checks zero sealed rows in Vault documents and versions,
  extraction jobs and results, and Agent runs and history events. Search
  and offline semantic ranking use the Vault version and extraction result
  rows. This fixture has no separate embeddings index. The test observes
  the absence of inputs to those search and ranking operations.
  Both ephemeral Chromium contexts check
  cookies, local and session storage, IndexedDB, caches and the URL.
  The runner emits only fixed phase results and discards raw process output.

## Demonstration limits

The fixture authorizes a synthetic review through an explicit in-memory
scope and the production T71 complete-set check. The fixture’s loopback broker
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
adds no dependency, licence, migration or runtime setting.
