# M1-T31 Private worker client for scoped vault procedures

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T31-service-rpc |
| Base | milestone/M1 |
| Depends on | T05, T07 |
| Requirements | REC-3, ROLE-3, ROLE-5, ADM-2 |
| Security-sensitive | yes |

## Goal

Keep database credentials and request scoping inside the worker. Give the storage handlers in T09 a small internal API for service-role PostgREST calls with explicit authority and a validated result.

## Scope

apps/worker/src/documents/service-rpc*.ts and docs/vault-rpc.md only. Use T07’s pinned Zod and existing Node runtime. Do not change handlers, manifests, authorization, bootstrap, SQL or browser code. Follow decisions 0007 and 0009.

## Acceptance criteria

- [ ] Permit only explicitly listed T05 RPC names and the read_vault_document_version procedure under review in T06. No caller-controlled URLs, paths or arbitrary RPC names. Derive p_company_id and p_actor_id from the verified context on every call. Prevent payload overrides. Accept a typed procedure input and validate the result via a required Zod schema supplied by the calling code. T09 owns operation schemas, resource identifiers and crypto.
- [ ] Support the configured Supabase service-role JWT from worker environment only. Document supported credential format. Reject unsafe origins, redirects, invalid configuration and invalid output. Bound both request and streamed response including an encoded 8 MiB envelope, honor cancellation and enforce a finite timeout. Include tests of the real loopback HTTP transport with synthetic data only.
- [ ] Return safe typed errors for inaccessible, denied, conflicting, malformed or unavailable outcomes. No credentials, database details or payloads in errors or logs. Document usage and extension for T24 and background work. Keep disabled until T09 registers the handlers.
- [ ] Pass frozen install, lint, typecheck and unit tests. Apply SECURITY.md section 5. No live models, real data, persistent database writes or secrets.

## Log

- todo — Split the bounded PostgREST transport from T09. Integrate after the T07 worker dependency lands.

- in_progress — Executor assigned the service-role transport with mandatory company and actor scope and a fixed list of allowed procedures.

- in_review — PR #35 at b8afe68. Fresh reviewer assigned to examine authorization, credential handling and the loopback checks. T09 owns integration.

- in_review — PR #35 at b8afe68. Fresh review reassigned after restart. Hosted run 49054401695 passed.

- changes_requested — Round 1. Queue the HTTP 500 and P0002 handling fix for the next executor slot. The reviewer confirmed the actual status on an isolated PostgREST 16.6 instance.

- changes_requested — First fix executor assigned to map the measured PostgREST 500/P0002 response to inaccessible and keep other server failures unavailable.

- in_review — PR #35 at b86e46e. Fresh reviewer assigned to verify missing resources, unrelated 500 responses and bounded error parsing.

- changes_requested — Round 2. Second fix executor assigned for unfinished uploads after an early response. Preserve the verified PostgREST error handling and close pending writes on settlement.

- in_review — PR #35 at 326a52e. Fresh third review assigned to recheck request cleanup on early responses, service credential boundaries and error mapping.

- in_review — APPROVE. Hosted run 49060912579 passed. Independent reviewer passed all 518 enabled units including early responses and missing-resource handling.

- done — PR #35 squash-merged. T34 supplies download receipts, T35 the metadata operation. T09 registers the handlers.
