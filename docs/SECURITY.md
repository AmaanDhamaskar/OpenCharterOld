# OpenCharter security model

OpenCharter stores a company's most sensitive records: ownership, privileged legal documents, investor
conversations and signed instruments. These rules are part of the definition of done for every task.

## 1. Assets

| Asset | Why it matters |
| --- | --- |
| Cap table and transactions | Defines who owns the company |
| Signed instruments and consents | Legal effect; tampering must be detectable |
| Privileged legal material | Disclosure can waive privilege |
| Investor pipeline, emails, deck analytics | Commercially sensitive; contains third-party personal data |
| Integration tokens (Google, Carta) | Grant access to systems outside OpenCharter |
| Model provider key | Spend and data exposure |

## 2. Trust boundaries

1. Browser to web app: authenticated users with roles; unauthenticated guests with single-purpose tokens.
2. Web app and worker to database: RLS for user sessions; scoped service access in the worker.
3. Worker to model provider: document content leaves the deployment to the provider the deployer chose.
4. Worker to MCP servers: third-party data enters as untrusted input.
5. Inbound content (email, uploads, shared links): untrusted.

## 3. Threats and required controls

| Threat | Control |
| --- | --- |
| A user reads another role's data | RLS on every table using shared helper functions; policy tests per table and role (see ARCHITECTURE section 4) |
| An operator sees privileged material of another operator type | `privileged` flag enforced in RLS; excluded from search, embeddings and sweeps by default |
| Guest link leaked or guessed | Tokens are random (at least 128 bits), hashed at rest, expiring, revocable, bound to one purpose and one resource; email code verification before content |
| Prompt injection through email, documents or web pages | Untrusted content is labelled; tool permissions fixed before reading; effectful actions need human approval; injection cases in evals |
| Agent takes an effectful action on its own | All effectful tools write a proposal to `agent_actions`; execution re-checks approval and approver authority in the database |
| Model output used as an identifier or scope | `company_id`, user ids and resource ids come from the session or job, never from model output |
| Secrets leak through logs or commits | No secrets in code; structured logs with redaction; secret scanning in CI; `.env*` ignored |
| Stolen database dump | Documents, tokens and envelope contents encrypted with keys wrapped by `APP_ENCRYPTION_KEY`, which is not in the database |
| Signed document altered after signing | Digital seal on the PDF; hash-chained signing events; document hashes on the certificate |
| Audit trail tampering | Append-only tables with triggers rejecting update and delete; hash chain for signing events |
| Malicious upload | File type validation by content, size limits, conversion and rendering in the worker with no network and a time limit, no inline rendering of user HTML |
| Cross-site scripting and request forgery | Framework defaults, strict Content Security Policy, no `dangerouslySetInnerHTML` on untrusted content, same-site cookies |
| Server-side request forgery through connectors or link previews | Outbound requests only to configured hosts; block private address ranges |
| Tracking data misuse | Viewer notice, configurable tracking level, truncated IP addresses, retention limit with a purge job |
| Runaway model spend | Per-run token limits, monthly ceiling enforced by the worker, mocked models in tests |
| Supply chain | Lockfile committed, dependency review in pull requests, licence check, minimal dependencies in `packages/equity` and `packages/signing` |

## 4. Rules for agents building this repository

- Never weaken or bypass RLS to make a test pass. Fix the policy or the test.
- Never use the service-role key in client code or in code reachable from the browser.
- Never log document contents, email bodies, tokens or keys.
- Never store real company data, real personal data or real credentials in fixtures. Use the fictional
  demo company.
- Never add a network call to a host that is not configured by the deployer.
- Cryptography uses the platform (`node:crypto`, WebCrypto) and well-known libraries. Do not write
  custom primitives. Record every cryptographic choice in `docs/decisions/`.
- A task that touches authentication, RLS, encryption, signing, guest tokens or agent tool permissions
  is **security-sensitive**: mark it so in the task file. The reviewer applies the checklist below, and
  the orchestrator reads the diff personally at the milestone review.

## 5. Security review checklist (reviewer)

- [ ] New or changed tables have RLS enabled, policies for all four operations, and tests for every role.
- [ ] No query in the worker or server code omits a `company_id` scope.
- [ ] No effectful path skips `agent_actions` approval or the authority re-check.
- [ ] Inputs validated with Zod at the boundary; outputs encoded for their context.
- [ ] Tokens are hashed at rest, expiring and single-purpose.
- [ ] No secrets, real personal data or real company data in the diff.
- [ ] Untrusted content cannot alter tool permissions or prompts' instruction sections.
- [ ] New dependencies are necessary, maintained and licence-compatible.
- [ ] Logs contain no sensitive content.
- [ ] Encryption uses the shared helpers; no new key handling outside `packages/signing` and the key module.

## 6. Human checkpoints

The owner reviews security posture at the end of M0 (access control), M3 (agent approvals) and M4
(signing and encryption). The orchestrator prepares `docs/reviews/M<n>.md` with a security section
for each.

## 7. Reporting

Until a security contact is published, report vulnerabilities privately to the repository owner. Do
not open public issues for vulnerabilities.
