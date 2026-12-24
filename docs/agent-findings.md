# Sweep finding storage

Migration 04800 gives the scheduled Equity and Compliance sweeps a private finding store.
A finding is scoped by company, workspace and the detector's stable fact key. Its current
version points to material history. Each filing has an independently readable receipt.
Table access is revoked for the service role and every human role, including invited guests.
The three operations below are available to the worker through its private service client.

## Worker operations

All three operations take `p_company_id`, `p_run_id`, `p_job_id`, `p_lease_token` and `p_fact`.

| Operation | Result |
| --- | --- |
| `check_sweep_finding` | Returns `new`, `duplicate` or `dismissed` for the current material version. Use this before generating an explanation. |
| `file_sweep_finding` | Takes a worker-generated `p_filing_id` UUID and atomically records a finding, filing receipt and audit row. Reuse the UUID for a retry of the same filing on the same attempt. |
| `read_sweep_finding_receipt` | Takes the same `p_filing_id` and returns the matching receipt from stored rows, or null when the current job attempt has no matching filing. Read it in a separate request after filing and before settling the job. |

Preview is advisory. Filing independently verifies the source and serializes with the
finding head. The receipt identifies the company, run, job, attempt, filing and finding,
and includes the workspace, exact fact key, material fact version, finding version and
reported severity. A rolled-back filing has no independently readable receipt.
Once the lease expires or its authority changes, all three operations fail closed.
The receipt lookup also revalidates source eligibility and the submitted version.

## Detector coordinates

Send an object with `workspace`, `kind`, `source_id`, `fact_key` and `fact_version`.
Use the detector key verbatim. Filing derives a fixed review step and severity from the
verified kind or phase. The request accepts only detector coordinates. Review and source
text remains in its originating record and follows its access rules.

- **Compliance** uses the [manual deadline detector](compliance-detection.md). Send
  the obligation ID as `source_id`, the detector's version string unchanged and its
  `state` as `deadline_state`. Storage verifies the open occurrence, exact revision
  and deadline. Approaching and due today are medium. Overdue is high. A higher severity
  on the same material version survives retry of a medium report.
- **Equity** uses the [integrity detector](integrity-detection.md). Send the ledger row
  UUID as `source_id`, the complete snapshot revision string as `ledger_revision`
  and the parsed detector version array as `fact_version`. Storage verifies the current
  snapshot and the row's own revision and position. An older posted row can be filed
  from a current snapshot and an unrelated append leaves its material identity intact.
  Claims about a missing link use the original approved posting evidence.
- A term mismatch additionally supplies the detector's `term_field` and
  `review_decision_ids`, the full array of decision IDs in proposal-index order from
  the audited review response, including dismissals. Storage checks all cited decision
  IDs against current affirmative decisions on the exact eligible version. The
  deterministic detector verifies the reviewed terms and their source spans.
- Signature evidence is limited to `signature_evidence_missing` in M3. Filing an
  `instrument_unsigned` fact requires authoritative signing evidence from a later
  milestone. Unavailable instruments can be reported through their ledger row without
  including the ineligible document or version ID.

The lease binds the exact active enrollment, run and workspace grant. Targeted jobs
can file only attached current targets. An Equity evidence-document target applies to
transactions that link the document through approved evidence. Source locks fence
obligation edits and Vault head changes. Equity also locks the company before
membership and enrollment to serialize with posting. The lease is checked again
after waits and before returning a filing receipt. The current Vault schema excludes
sealed formats through the sweep media allowlist. Recheck the explicit seal flag when
that metadata becomes available.

## Dismissals and history

An equivalent filing reuses both the finding and its current version. Its dismissal
survives reruns and severity changes. A different verified material fact advances the
same finding to a new version and clears the active dismissal. Historical source
versions cannot replace current material. The filing history and audit rows identify
each accepted submission and its material version. T89 uses the tenant-scoped finding
head and exact material version for human reads and dismissal. T90 covers multi-session
serialization.

No new dependencies or environment variables are required. OpenCharter code is
AGPL-3.0-or-later. The implementation uses the existing PostgreSQL and Supabase
configuration. Run `pnpm test:db` against disposable local Supabase to exercise the
synthetic cases.
