# Pending guest proof primitives

The private signing worker can issue and check pending browser proofs for the
[guest browser contract](signing-browser-requests.md) and
[ADR 0074](decisions/0074-signing-browser-binding.md). These checks authenticate
a proof set for a supplied state. The signing transaction determines authority
and owns all state transitions.

## Worker inputs and outputs

- Load the service with the independently configured company UUID, the exact
  canonical HTTPS origin (up to 512 characters, including any non-default port)
  and a positive unsigned 32-bit key generation. Supply trusted UTC epoch
  milliseconds as nonnegative safe integers. Use the locked database state and
  server time when admitting a command.
- After the broker admits a shell start, supply the signer or viewer landing
  family to **issueStart**. The worker generates a fresh random UUIDv4 flow
  selector and independent 32-byte cookie, tab and command secrets. The cookie
  value is **gb1.<flow-uuid>.<secret>** (84 characters). The tab proof is
  **gt1.<secret>** and each command proof is **gc1.<secret>** (47 characters
  each). All secrets and MACs use canonical unpadded base64url. Start returns
  distinct redeem, continue and logout proofs.
- A redemption or resend transaction supplies the exact T13 scope (company,
  envelope, immutable review revision, assignment, purpose and nullable
  finalization attempt), non-null T118 invitation issuance UUID, invitation
  verifier and expiry, and the exact T35 challenge UUID, issuance time and
  expiry. The worker uses **issueCodeEntry** with that candidate, the trusted
  binding, the previous bundle and the earliest applicable live authority
  deadline. Each bundle has fresh verify, resend, continue and logout proofs.
  Rotation preserves the binding, cookie and tab and advances the command
  generation without wrapping. A new issuance changes the challenge
  UUID. A rotation for the same challenge preserves its immutable tuple.
- Persist only the **durable** result, which contains keyed verifiers and
  bounded metadata. Deliver **cookie** only to the component setting the
  HttpOnly pending cookie. The initiating document receives only **tab**,
  consisting of the flow selector, challenge selector when applicable, the
  initial tab proof at start and the current set of command proofs. Subsequent
  replies carry fresh command proofs and never set a pending cookie. Keep the
  tab material in document memory and release it only after the matching
  transition commits. Do not serialize the worker's complete result.
- **verifyCurrent** takes independently loaded binding and current bundle
  metadata and verifiers, the command chosen by the worker route, the earliest
  live deadline and the exact live challenge identifier and state when bound.
  Supply the bounded normalized request (observed Origin, flow selector,
  challenge selector or null, cookie, tab and one command proof). Bind the
  cookie name to the flow selector before calling. Reject noncanonical inputs,
  unexpected fields and unsupported stages with the same false result.
  Configuration and issuance failures have fixed messages. Keep tokens,
  MACs, selectors and private state out of diagnostics.

The MAC input is a canonical JSON array of bounded positional values, with a
fixed namespace, format version, key generation and separate HMAC-SHA-256
domains for the cookie, tab and command. It binds the origin, company, family,
flow, binding generation and original timestamps. The tab MAC includes the
cookie verifier, and the command MAC includes both. Command MACs also pin the
command generation, stage, deadlines and, once established, the invitation,
T13 scope and challenge. A pending continue proof binds its one eligible
source command. Comparisons of authenticators use fixed-size 32-byte values
and Node's constant-time comparison. The flow selector is a lookup hint for
the configured company.

The initial binding expires at start plus fifteen minutes. The current
bundle also ends at any earlier live authority deadline. Rotations preserve
the earlier bound. A verify proof ends at the earlier of that deadline and
the challenge expiry, at most ten minutes after challenge issuance. Resend
and pending logout can address an expired or exhausted current challenge
until their own deadline. A retired challenge cannot authenticate these
commands. Expiration is exclusive and the worker rejects use before issuance.
T13 invitation verification and the under-lock exact invitation checks still
apply to redemption. A consumed invitation's original expiration does not
stop an otherwise live resend.

## Issuance continuation

Use the [T120 authority and lock order](signing-browser-requests.md#authority-issuance-and-replay).
Under the company and ordered authority and credential locks, check the exact
flow row and generation before metering or effects. Before redemption or
resend admission, verify the ordinary command for the current stage, exact
parents and plan. Reject a legacy invitation with a null issuance reference
before creating work. Pin the corresponding source continue verifier and
context to the exact worker-controlled operation and its authenticated scope.
The source verifier authenticates the original tab's proof. It cannot select
a committed issuance or a resulting challenge.

After issuance commit, keep at most one retained source snapshot separate
from the current code-entry bundle. Keep the source context and continue
verifier, the result invitation and challenge IDs, the first result bundle
generation and the original exclusive retention deadline. Calculate that
deadline at issuance from the earliest applicable binding, live authority
and resulting challenge expiry, and include the original invitation expiry
for redemption. Keep the separate committed correlation to the exact admitted
operation and authenticated scope. Never synthesize a retained snapshot from an
ordinary bundle in order to answer a request.

Before calling **verifyRetainedContinue**, the integrating worker must
independently resolve that private committed correlation under lock and
check that the exact result and all parents are still live. For redemption,
recheck the original pinned authenticated capability. For resend, preserve
the source challenge binding. Supply the retained source, exact current
result, current live eligibility and original cookie, tab and source
continue proof. The request's challenge selector identifies the source
challenge for resend, and is null for redemption. Only the independent
committed correlation identifies the result. The helper checks the source
MAC separately from the rotating current bundle and rejects a mismatched
result, a stale deadline and a crossed source. A true result is one check
within the transaction.

The caller enforces the strictly increasing unsigned 32-bit continuation
sequence starting at one. Commit the accepted sequence and new code-entry
bundle together before replying. A lost reply can be followed by another
explicit attempt with a higher sequence and the original retained source
proof. Rotate the resulting bundle each time and keep the retained verifier
and its original deadline. Under the flow lock retire that verifier on
admission of a valid successor verify, resend or logout, including when the
admitted operation later fails. Retire it on invalidation or expiry as well.
A new unbound continue proof cannot become retained until its own issuance
commits. On continuation return only fresh command proofs. The operation
sends no mail, charges no meter, and issues no cookie, code or session.

## Deployment and remaining gates

Provision **APP_SIGNING_GUEST_PROOF_KEY** with 32 independently generated
random bytes in canonical base64 through the guest worker's secret store.
Keep the secret outside the database and separate from T13, the broker shell
proof key and provider or encryption keys. Coordinate generation changes.
Close admission, drain work and invalidate the affected proofs when changing
the key or active generation.

The qualified broker and worker still need the T120 HTTPS, Origin and Host,
cookie scoping and duplicate handling, single dispatch, secrecy and transport
checks. Session issuance, session-stage proofs, revocation, exact receipt
recovery, T42 budgets, delivery and protected actions remain separate
integration gates. The primitives have no database, browser, mailbox or
network path. Database and browser qualification is required before activating
the guest lane. Node's platform crypto and the existing Zod dependency are
used. No dependency or licence changes are required.
