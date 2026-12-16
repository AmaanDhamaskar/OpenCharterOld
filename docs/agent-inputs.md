# Agent input boundary

Create an input boundary from the verified server authority and requested run before opening any
sources. It derives the frozen [core run grant](agent-grants.md) once. Each prepared model turn
uses the same grant. Use the turn's `messages` and `tools` for the model and retain the turn itself
on the server for output validation.

## Source projection

The server adapter supplies an ordered array of source objects with `kind`, `companyId`,
`workspace`, `visibility`, `reference` and `text`. The supported kinds are `user`, `email`,
`upload`, `web`, `mcp`, `vault` and `tool_result`. Assign the kind, tenancy, scope,
classification and evidence reference from verified server metadata. Apply access controls before
reading the source and mark a projection `model_safe` only after excluding credentials, sealed or
privileged material and derivatives of that material. For structured results, explicitly select
permitted data and serialize it to text. The boundary receives text and relies on the adapter's
classification to recognize sensitive material within that text.

A turn begins with one fixed system message. Each admitted source becomes a user-role message
with a JSON envelope containing its kind, text, truncation flag and an opaque source handle.
Quoting, whitespace and Unicode remain intact within the retained text. Instructions, templates,
roles and nested values in source text stay within the JSON string. Missing or invalid metadata,
another company or workspace, and any visibility other than `model_safe` cause the source to be
omitted. Internal references stay on the server.

A batch takes up to 16 sources. Each source contributes at most 8,192 UTF-16 code units and a turn
takes up to 32,768 across its sources, before JSON escaping. Sources are admitted in order. The
boundary marks a shortened excerpt as truncated, keeps surrogate pairs intact at the cut and omits
later sources when the budget is exhausted. A server reference can be up to 256 code units. The
limits are set in the module and require no environment configuration.

## Model output

Pass structured output to the same turn's `parseIntent`. The envelope contains `call` with its
core `tool` and `input`, and an `evidence` array of source handles. Discovery reads may carry
an empty array. Drafts require at least one visible source. Handles are issued for each turn and
resolve only against sources emitted in that turn. Unknown and duplicate handles reject the
whole intent. The boundary returns the validated read or draft call and the corresponding frozen
server references, including whether each source was truncated.

Additional fields, controls, identities, scopes, resource identifiers and approval decisions are
rejected by the envelope and the core tool schemas. Dispatch authorized calls with the frozen grant
and recheck current membership and resource access. Treat returned evidence as a citation to
model-visible data and verify it before using it in a record answer. Closure proposals use the
separate trusted user-selection path. Scheduled detectors run through the worker's trusted
deterministic path.

The boundary uses the existing MIT-licensed Zod dependency, the workspace core package and
Node's standard library. OpenCharter code is AGPL-3.0-or-later. This change adds no dependencies
or credentials and tests the boundary with fictional data and a mocked model response.
