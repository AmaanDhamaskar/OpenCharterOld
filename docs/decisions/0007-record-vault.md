# 0007 Company record and vault integration

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-12 |
| Decided by | orchestrator |

## Access and persistence

Use the verified session's default company from M0 for normal workspace routes. Enforce tenant and scope again on each operation. Record-scoped members can maintain the company record. A legal document can use the Legal scope, so counsel can reach it without general directory access. Privileged items require Legal scope and the existing privileged-role check. No privileged content, names or snippets enter search, embeddings, automatic extraction, or third-party calls in M1. No cross-company links. Keep privilege immutable per document, including its versions. Render only links to resources the current caller may see.

This release serves one company per deployment. The web app uses the caller's Supabase session. Only the worker holds the long-lived service and master credentials. For synchronous vault operations the web server can forward the caller's access token over a configured private transport to the worker. The worker verifies the user with Auth, rechecks the explicit company and target, and uses restricted SQL operations. No anonymous worker file routes. Local development uses loopback. Require an authenticated encrypted route between separate hosts. Worker service requests always carry the trusted company. No request bodies, file contents, hashes of credentials, credentials or URLs with tokens in logs.

Use versioned PostgreSQL migrations for metadata and bounded encrypted document payloads. This allows atomic document and version writes without a separate public bucket. Use an 8 MiB incoming file limit in M1 with matching request limits and a bounded parser. The worker stores company key envelopes using the M0 wrapper. Keep plaintext keys inside the worker and signing helpers. Derive distinct authenticated encryption contexts per company, document, version and purpose. Store no plaintext original or converted body in events or SQL. Audited content reads must authorize before decryption. Search authorized nonprivileged material in the worker. Use a bounded workload, encrypted stored derivatives and no unconfigured remote services.

## Records and events

Use UUIDs and UTC timestamps. Event payloads have a stable record type, record ID, before and after domain state, source document and version when applicable. Store actor, tenant, scope, privilege and time in the existing event columns. Trigger or transactionally append an event on every record mutation. Avoid duplicate ciphertext, secrets and document bodies. Event reads enforce the same access as their sources. Historical views use deterministic ordering for ties.

Use the existing company name and one profile per tenant. The directory contains people, organizations and dated officer and director appointments. Keep authorized shares tied to the official OCF stock-class records arriving in M2. M1 can display an empty reference view and source documents. Do not store a parallel equity ledger or invent class data. M1 links can join existing record types. Add transaction, approval and envelope adapters as those authoritative tables arrive.

## Extraction

Treat files and model output as untrusted input. Keep conversion and parsing out of the web request. The worker processes durable, company-scoped jobs with bounded retries, no network during conversion and an enforced time limit. Return page text and provide exact source spans in UTF-16 offsets within the page. Keep the source version immutable. A proposal can never update a confirmed term on its own. A person must inspect and confirm it. Keep the original proposed value, exact quote, source version, page and offsets even after correction.

Provide an offline deterministic suggestion path for the synthetic demo, and a validated, injected model boundary for extraction. M3 supplies the provider registry and live spend controls. No live calls in M1. A model can propose field values and citations only. Company, access, document identity, approvals and all writes are controlled by the application.
