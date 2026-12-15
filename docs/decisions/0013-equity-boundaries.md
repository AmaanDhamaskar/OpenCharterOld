# 0013 Equity boundaries and approval

Accepted on 2026-12-14 by the orchestrator for M2. See [the product requirements](../PRODUCT.md#3-equity-workspace) and [equity engine](../ARCHITECTURE.md#6-equity-engine-packagesequity).

## Distribution and validation

Use the official [OCF v1.2.1 release](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/releases/tag/v1.2.1), commit `44e46814da79e48708961b9fa1a019d68038a95b`. Keep the unmodified reference schemas in a separate directory with their own licence, notices and integrity inventory. Their [Schema and Documentation License](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF/blob/v1.2.1/LICENSE.md) applies to those files. Preserve the upstream copyright and original file links. Do not republish a modified specification. Application code stays AGPL-3.0-or-later. Validation is offline and selects a known schema by type. Ignore no validation errors. Data cannot supply a schema, fetch URL, executable expression or authority.

OCF objects retain all accepted fields and identifiers, including references and the original exact decimal strings. Validate the whole incoming package, its object references and resulting state before accepting an import. Filesystem paths from an import are data only. Reject unsupported operations or incomplete histories explicitly. An export must revalidate against the pinned official files. No second ledger, floating point conversion, database ownership arithmetic or inferred terms.

## Computation

Use pure TypeScript in `packages/equity`. Its decimal arithmetic library uses exact integer ratios internally so division can remain exact until an explicit rounding boundary. Keep whole share counts integral and handle any fractional entitlement under a stated policy. Price, currency and rate inputs use decimal strings. Bound sizes, scale and iteration. Require explicit dates, rounding, day counts, and contract choices where they affect the result. Name assumptions in the UI and in each independently derived golden case. Keep input parsing, output formatting and engine code deterministic. Adapters for I/O and language interpretation live outside the engine.

## Who may do what

- Apply current company and Equity scope to each read. Admins have the default scopes. Members assigned Equity may propose changes. Counsel and finance with Equity can read the ledger. Advisors have no Equity scope. Only a current admin can approve a posting, including an import. A stakeholder view uses a separately verified holder mapping and a narrow projection. Never grant wider workspace access just to show a holding.
- Separate the recorded admin decision to enter a transaction from the corporate consent behind it. Track missing consent and instrument evidence independently. Use exact authorized vault versions. Expand consent and signature links as the authoritative M4 and M5 records become available. Never claim a draft was signed, sent or legally effective.
- Bind an explicit human approval to one company, the proposed operation, immutable validated contents and expected prior ledger revision. Display the effect before confirmation. Record the verified user and time. On execution recheck authority, revision, approval, content and references. Use a locked atomic operation for the ledger, approval consumption and history. Deny direct writes. The worker validates every payload against the pinned schemas on the trusted write path. Only the worker holds the service credential. A guest or browser cannot invoke a privileged database write.
- Simulations use separate state. A scenario cannot post to the ledger. Keep saved copies private unless an authorized person explicitly approves sharing that exact snapshot. Apply the [guest safeguards](../SECURITY.md#3-threats-and-required-controls) to guest links. Never grant an anonymous reader ledger access. Use an authenticated, scoped recipient for internal sharing.
- M2 can prepare typed, user-confirmed simulator inputs and grant packets. M3 adds the model provider and agent tools. M4 adds the signature transport. Reuse one human approval boundary per effect and require any later agent action to pass its own approval checks. Use only synthetic fixtures and local stand-ins in tests.

## Reviewed M2 storage paths (2026-12-15)

M2 uses one checked revision for complete OCF objects and a private posting journal. The
journal ties ordered objects to the immutable proposal and admin decision that supplied the
batch, review digest and exact vault evidence. The database advances the revision and commits
the journal, objects, history and audit together under the company lock. The worker validates
the pinned schemas and resulting ledger before posting. The human decision authorizes recording
the batch. Corporate consent and future M3 agent approval each have their own evidence or
approval boundary.
[Storage migration](../../supabase/migrations/20261201001800_equity_posting_storage.sql) · [Current posting RPC](../../supabase/migrations/20261201003600_active_equity_decisions.sql) · [Evidence](../equity-transaction-sources.md)

The journal gives readers a complete immutable revision to verify and leaves the original OCF
objects available for export and deterministic replay. Import provenance belongs to the posted
revision and its approved manifest. Carta remains the ledger of record in M8 mirror mode.
Downloads require committed authorization for the exact verified head. Scenarios keep versioned
inputs outside the posting path and replay the saved historical prefix. A share requires a
recorded admin decision, current authority and an authenticated recipient. Deployers verify
durability before enabling each worker operation and use commit-only mode for the scenario and
download gateways.
[Ledger reads](../equity-reading.md) · [Exports](../equity-export-authorization.md) · [Scenarios](../private-scenarios.md) · [Authenticated sharing](../scenario-security.md) · [Worker switches](../ARCHITECTURE.md#deployment)

This reconciliation changes documentation only. It adds no runtime configuration or dependencies.
Application code remains AGPL-3.0-or-later. The pinned OCF v1.2.1 schemas retain their separate
[Schema and Documentation License](0014-ocf-reference.md#distribution-terms).

## Grant packet review

The M2 grant handoff uses SHA-256 from `node:crypto` over UTF-8 JSON with
object keys sorted by code unit and arrays kept in their recorded order.
The versioned packet contains the intended action, tenant, checked
revision and date, parties, terms and exact evidence links. The digest
identifies the reviewed content and provides the idempotency key for an
exact retry. Review authority is bound separately to the exact verified
admin grant in the encrypted Next.js server action closure. Neither
binding is a persisted approval. M4 owns the signature approval and
transport. See [grant packets](../grants.md#draft-grant-packets).
