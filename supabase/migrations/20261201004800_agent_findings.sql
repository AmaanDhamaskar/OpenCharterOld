-- Private finding heads, material history and attempt-bound filing receipts.
create table opencharter_private.agent_findings (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  workspace_scope text collate "C" not null check (workspace_scope in ('equity', 'compliance')),
  source_id uuid not null,
  fact_key text collate "C" not null check (length(fact_key) between 1 and 200),
  version integer not null check (version > 0),
  source_fact_version jsonb not null,
  severity text not null check (severity in ('medium', 'high')),
  last_detected_at timestamptz not null,
  dismissed_at timestamptz,
  dismissed_by uuid,
  primary key (company_id, id),
  unique (company_id, workspace_scope, fact_key),
  check ((dismissed_at is null) = (dismissed_by is null))
);

create table opencharter_private.agent_finding_versions (
  company_id uuid not null,
  finding_id uuid not null,
  version integer not null check (version > 0),
  fact_version jsonb not null,
  deadline date,
  proposed_next_step text not null,
  recorded_at timestamptz not null,
  primary key (company_id, finding_id, version),
  foreign key (company_id, finding_id) references opencharter_private.agent_findings (company_id, id)
);

alter table opencharter_private.agent_findings add constraint agent_findings_current_version_fk
  foreign key (company_id, id, version)
  references opencharter_private.agent_finding_versions (company_id, finding_id, version)
  deferrable initially deferred;

create table opencharter_private.agent_finding_filings (
  company_id uuid not null,
  id uuid not null,
  run_id uuid not null,
  job_id uuid not null,
  attempt integer not null check (attempt between 1 and 4),
  finding_id uuid not null,
  version integer not null,
  source_fact_version jsonb not null,
  reported_severity text not null check (reported_severity in ('medium', 'high')),
  recorded_at timestamptz not null,
  primary key (company_id, id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id),
  foreign key (company_id, job_id) references opencharter_private.agent_jobs (company_id, id),
  foreign key (company_id, finding_id, version)
    references opencharter_private.agent_finding_versions (company_id, finding_id, version)
);

alter table opencharter_private.agent_findings enable row level security;
alter table opencharter_private.agent_finding_versions enable row level security;
alter table opencharter_private.agent_finding_filings enable row level security;
revoke all on opencharter_private.agent_findings, opencharter_private.agent_finding_versions,
  opencharter_private.agent_finding_filings from public, anon, authenticated, service_role;
create policy agent_findings_private on opencharter_private.agent_findings
  for all using (false) with check (false);
create policy agent_finding_versions_private on opencharter_private.agent_finding_versions
  for all using (false) with check (false);
create policy agent_finding_filings_private on opencharter_private.agent_finding_filings
  for all using (false) with check (false);
create trigger agent_finding_versions_append_only
  before update or delete or truncate on opencharter_private.agent_finding_versions
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger agent_finding_filings_append_only
  before update or delete or truncate on opencharter_private.agent_finding_filings
  for each statement execute function opencharter_private.reject_history_mutation();

create type opencharter_private.verified_sweep_finding as (
  workspace_scope text,
  source_id uuid,
  fact_key text,
  fact_version jsonb,
  severity text,
  deadline date,
  proposed_next_step text,
  attempt integer,
  actor_id uuid
);

-- All inputs are exact detector coordinates. No citation text, model text or legal
-- instructions cross this boundary. Keep the job, source and finding lock order.
create function opencharter_private.verify_sweep_finding(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_fact jsonb
)
returns opencharter_private.verified_sweep_finding
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  job opencharter_private.agent_jobs;
  fact opencharter_private.verified_sweep_finding;
  obligation public.obligations;
  transaction_row public.ocf_objects;
  detector_kind text := p_fact ->> 'kind';
  term_field text := p_fact ->> 'term_field';
  deadline_state text := p_fact ->> 'deadline_state';
  ledger_revision text := p_fact ->> 'ledger_revision';
  submitted_version jsonb := p_fact -> 'fact_version';
  ledger_money jsonb;
  cited_review_ids jsonb;
  consent_document uuid;
  instrument_document uuid;
  instrument_version uuid;
  head_version uuid;
  head_eligible boolean;
  review_ids jsonb;
  targets opencharter_private.sweep_target[];
begin
  perform opencharter_private.require_agent_job_worker();
  fact.workspace_scope := p_fact ->> 'workspace';
  if jsonb_typeof(p_fact) is distinct from 'object' or octet_length(p_fact::text) > 16384 then
    raise exception 'Invalid sweep finding' using errcode = '22023';
  end if;
  if p_fact - array['workspace', 'source_id', 'kind', 'term_field', 'fact_key', 'fact_version',
      'deadline_state', 'ledger_revision', 'review_decision_ids'] <> '{}'::jsonb
    or coalesce(fact.workspace_scope, '') not in ('compliance', 'equity')
    or coalesce(p_fact ->> 'source_id', '') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or not (p_fact ?& array['workspace', 'source_id', 'kind', 'fact_key', 'fact_version']) then
    raise exception 'Invalid sweep finding' using errcode = '22023';
  end if;
  fact.source_id := (p_fact ->> 'source_id')::uuid;

  -- Equity posting takes the company write lock before membership locks. Hold
  -- its conflicting share lock in the same position to fence ledger appends.
  if fact.workspace_scope = 'equity' then
    perform 1 from public.companies as c where c.id = p_company_id for share of c;
  end if;
  job := opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  if (fact.workspace_scope = 'equity' and job.kind <> 'record_integrity_sweep')
    or (fact.workspace_scope = 'compliance' and job.kind <> 'compliance_sweep') then
    raise exception 'Sweep finding unavailable' using errcode = 'P0002';
  end if;
  select r.actor_id into strict fact.actor_id from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = p_run_id and r.workspace_scope = fact.workspace_scope;
  fact.attempt := job.attempt;

  if fact.workspace_scope = 'compliance' then
    if detector_kind is distinct from 'manual_deadline'
      or coalesce(deadline_state, '') not in ('approaching', 'due_today', 'overdue')
      or p_fact ?| array['term_field', 'ledger_revision', 'review_decision_ids'] then
      raise exception 'Invalid sweep finding' using errcode = '22023';
    end if;
    select o.* into obligation from public.obligations as o
    where o.company_id = p_company_id and o.id = fact.source_id
      and o.source_type = 'manual' and o.status = 'open' for share of o;
    if not found then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;
    fact.fact_key := concat_ws(':', 'compliance', detector_kind, p_company_id, obligation.id);
    fact.fact_version := to_jsonb(obligation.revision::text || ':' || to_char(obligation.due_on, 'YYYY-MM-DD'));
    fact.deadline := obligation.due_on;
    fact.severity := case deadline_state when 'overdue' then 'high' else 'medium' end;
    fact.proposed_next_step := 'Review the deadline with the designated reviewer.';

    targets := opencharter_private.read_sweep_event_targets(p_company_id, p_run_id);
    if targets is not null and not
      (row('obligation', obligation.id)::opencharter_private.sweep_target = any(targets)) then
      raise exception 'Sweep finding unavailable' using errcode = 'P0002';
    end if;
  else
    if coalesce(detector_kind, '') not in ('corporate_consent_missing', 'instrument_evidence_missing',
      'instrument_evidence_unavailable', 'signature_evidence_missing', 'instrument_term_mismatch')
      or ledger_revision is null or ledger_revision !~ '^[1-9][0-9]{0,18}$'
      or p_fact ? 'deadline_state'
      or (detector_kind = 'instrument_term_mismatch' and (
        coalesce(term_field, '') not in ('amount', 'valuationCap') or not (p_fact ? 'review_decision_ids')))
      or (detector_kind <> 'instrument_term_mismatch' and p_fact ?| array['term_field', 'review_decision_ids'])
      or jsonb_typeof(submitted_version) is distinct from 'array' then
      raise exception 'Invalid sweep finding' using errcode = '22023';
    end if;
    if jsonb_array_length(submitted_version) <> 6 then
      raise exception 'Invalid sweep finding' using errcode = '22023';
    end if;
    if ledger_revision is distinct from (
      select p.ledger_revision::text from public.equity_postings as p
      where p.company_id = p_company_id order by p.ledger_revision desc limit 1
    ) then
      raise exception 'Sweep finding unavailable' using errcode = 'P0002';
    end if;
    select o.* into transaction_row from public.ocf_objects as o
    where o.company_id = p_company_id and o.id = fact.source_id
      and opencharter_private.is_equity_evidence_transaction(o.object_type);
    if not found then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;

    -- Match the original approved evidence manifest using T24's exact posting identity.
    select (array_agg(e.document_id) filter (where e.kind = 'consent'))[1],
      (array_agg(e.document_id) filter (where e.kind = 'instrument'))[1],
      (array_agg(e.document_version_id) filter (where e.kind = 'instrument'))[1]
    into consent_document, instrument_document, instrument_version
    from public.equity_postings as j
    join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
      and a.request_id = j.request_id and a.decision = 'approve'
      and a.decided_by = j.approved_by and a.decided_at = j.approved_at
    join public.equity_proposals as p on p.company_id = a.company_id and p.id = a.request_id
      and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
      and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
    left join lateral jsonb_to_recordset(p.evidence)
      as e(transaction_id text, kind text, document_id uuid, document_version_id uuid)
      on e.transaction_id collate "C" = transaction_row.ocf_id
    where j.company_id = p_company_id and j.id = transaction_row.posting_id
    group by j.id;
    if not found then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;

    perform 1 from public.documents as d
    where d.company_id = p_company_id and d.workspace_scope = 'equity' and not d.privileged
      and d.id in (consent_document, instrument_document)
    order by d.id for share of d;
    targets := opencharter_private.read_sweep_event_targets(p_company_id, p_run_id);
    if targets is not null and not (
      row('equity_posting', transaction_row.posting_id)::opencharter_private.sweep_target = any(targets)
      or coalesce(row('evidence_document', consent_document)::opencharter_private.sweep_target = any(targets), false)
      or coalesce(row('evidence_document', instrument_document)::opencharter_private.sweep_target = any(targets), false)
    ) then
      raise exception 'Sweep finding unavailable' using errcode = 'P0002';
    end if;

    if detector_kind = 'corporate_consent_missing' then
      if consent_document is not null then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;
      fact.proposed_next_step := 'Ask counsel to verify and link the consent record.';
    elsif detector_kind = 'instrument_evidence_missing' then
      if instrument_document is not null then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;
      fact.proposed_next_step := 'Locate and verify the exact instrument version.';
    else
      select v.id, opencharter_private.sweep_evidence_media(v.media_type) into head_version, head_eligible
      from public.documents as d
      join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
      where d.company_id = p_company_id and d.id = instrument_document
        and d.workspace_scope = 'equity' and not d.privileged
        and exists (select 1 from public.document_versions as linked
          where linked.company_id = d.company_id and linked.document_id = d.id and linked.id = instrument_version)
      order by v.version_number desc limit 1;
      if not found then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;

      if detector_kind = 'instrument_evidence_unavailable' then
        if head_version = instrument_version and head_eligible then
          raise exception 'Sweep finding unavailable' using errcode = 'P0002';
        end if;
        fact.proposed_next_step := 'Verify access to the linked instrument version.';
      elsif head_version <> instrument_version or not head_eligible then
        raise exception 'Sweep finding unavailable' using errcode = 'P0002';
      elsif detector_kind = 'signature_evidence_missing' then
        fact.proposed_next_step := 'Ask counsel to verify signature evidence for this instrument version.';
      else
        -- Match T33's recorded monetary fields without interpreting amounts.
        -- T95 verifies the encrypted proposal field and exact citation.
        ledger_money := case
          when term_field = 'amount' then transaction_row.payload -> 'investment_amount'
          when jsonb_typeof(transaction_row.payload -> 'conversion_triggers') = 'array' then
            case when jsonb_array_length(transaction_row.payload -> 'conversion_triggers') = 1 then
              transaction_row.payload #> '{conversion_triggers,0,conversion_right,conversion_mechanism,conversion_valuation_cap}'
            end
        end;
        if transaction_row.object_type <> 'TX_CONVERTIBLE_ISSUANCE'
          or jsonb_typeof(ledger_money -> 'currency') is distinct from 'string'
          or jsonb_typeof(ledger_money -> 'amount') is distinct from 'string'
          or ledger_money is distinct from
            jsonb_build_object('currency', ledger_money -> 'currency', 'amount', ledger_money -> 'amount')
          or (ledger_money ->> 'currency') collate "C" !~ '^[A-Z]{3}$'
          or (ledger_money ->> 'amount') collate "C" !~ '^[+-]?[0-9]{1,64}([.][0-9]{1,64})?$'
          or jsonb_typeof(submitted_version -> 5) is distinct from 'array'
          or exists (
            select 1 from public.equity_postings as j
            join public.equity_proposals as p on p.company_id = j.company_id and p.id = j.request_id
            cross join lateral jsonb_to_recordset(p.evidence)
              as e(transaction_id text, kind text, document_version_id uuid)
            where j.company_id = p_company_id and e.kind = 'instrument'
              and e.document_version_id = instrument_version
              and (j.id <> transaction_row.posting_id or e.transaction_id collate "C" <> transaction_row.ocf_id)
          ) then
          raise exception 'Sweep finding unavailable' using errcode = 'P0002';
        end if;
        -- Require the full current review manifest and a nonempty ordered
        -- subset of its affirmative decisions on this exact instrument version.
        select coalesce(jsonb_agg(d.id order by d.proposal_index), '[]'::jsonb),
          jsonb_agg(d.id order by d.proposal_index) filter (
            where d.action in ('confirm', 'correct') and (submitted_version -> 5) @> jsonb_build_array(d.id)
          )
        into review_ids, cited_review_ids
        from public.document_term_decisions as d
        where d.company_id = p_company_id and d.document_id = instrument_document
          and d.document_version_id = instrument_version;
        if review_ids is distinct from (p_fact -> 'review_decision_ids')
          or cited_review_ids is null or cited_review_ids is distinct from (submitted_version -> 5) then
          raise exception 'Sweep finding unavailable' using errcode = 'P0002';
        end if;
        fact.proposed_next_step := 'Ask counsel to reconcile the reviewed instrument term with the posted transaction.';
      end if;
    end if;
    fact.fact_key := concat_ws(':', 'equity', p_company_id, transaction_row.id, detector_kind, term_field);
    fact.fact_version := jsonb_build_array(transaction_row.ledger_revision::text, transaction_row.position,
      case when detector_kind in ('signature_evidence_missing', 'instrument_term_mismatch') then instrument_document end,
      case when detector_kind in ('signature_evidence_missing', 'instrument_term_mismatch') then instrument_version end,
      null::uuid, cited_review_ids);
    fact.severity := case detector_kind when 'instrument_term_mismatch' then 'high' else 'medium' end;
  end if;

  if fact.fact_key is distinct from (p_fact ->> 'fact_key')
    or fact.fact_version is distinct from submitted_version then
    raise exception 'Sweep finding unavailable' using errcode = 'P0002';
  end if;
  perform opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  return fact;
end;
$$;

create function public.check_sweep_finding(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_fact jsonb
)
returns text
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  fact opencharter_private.verified_sweep_finding;
  disposition text;
  current_fact_version jsonb;
  current_deadline date;
begin
  fact := opencharter_private.verify_sweep_finding(p_company_id, p_run_id, p_job_id, p_lease_token, p_fact);
  select case when f.dismissed_at is null then 'duplicate' else 'dismissed' end, v.fact_version, v.deadline
  into disposition, current_fact_version, current_deadline
  from opencharter_private.agent_findings as f
  join opencharter_private.agent_finding_versions as v
    on (v.company_id, v.finding_id, v.version) = (f.company_id, f.id, f.version)
  where f.company_id = p_company_id and f.workspace_scope = fact.workspace_scope
    and f.fact_key = fact.fact_key;
  if not found then return 'new'; end if;
  if jsonb_typeof(current_fact_version -> 5) = 'array'
    and not ((fact.fact_version -> 5) @> (current_fact_version -> 5)) then
    raise exception 'Sweep finding unavailable' using errcode = 'P0002';
  end if;
  if (case fact.workspace_scope when 'compliance' then fact.deadline is distinct from current_deadline
    else fact.fact_version is distinct from current_fact_version end) then
    return 'new';
  end if;
  return disposition;
end;
$$;

create function opencharter_private.sweep_finding_receipt(
  p_filing opencharter_private.agent_finding_filings, p_fact opencharter_private.verified_sweep_finding
)
returns jsonb
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select jsonb_build_object('company_id', p_filing.company_id, 'run_id', p_filing.run_id,
    'job_id', p_filing.job_id, 'attempt', p_filing.attempt, 'filing_id', p_filing.id,
    'finding_id', p_filing.finding_id, 'version', p_filing.version, 'workspace', p_fact.workspace_scope,
    'fact_key', p_fact.fact_key, 'fact_version', p_filing.source_fact_version, 'severity', p_filing.reported_severity);
$$;

create function public.read_sweep_finding_receipt(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_fact jsonb, p_filing_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  fact opencharter_private.verified_sweep_finding;
  filing opencharter_private.agent_finding_filings;
begin
  fact := opencharter_private.verify_sweep_finding(p_company_id, p_run_id, p_job_id, p_lease_token, p_fact);
  select x.* into filing from opencharter_private.agent_finding_filings as x
  join opencharter_private.agent_findings as f on (f.company_id, f.id) = (x.company_id, x.finding_id)
  where x.company_id = p_company_id and x.run_id = p_run_id and x.job_id = p_job_id and x.attempt = fact.attempt
    and x.id = p_filing_id and x.reported_severity = fact.severity
    and f.workspace_scope = fact.workspace_scope and f.fact_key = fact.fact_key
    and x.source_fact_version = fact.fact_version;
  if not found then return null; end if;
  return opencharter_private.sweep_finding_receipt(filing, fact);
end;
$$;

create function public.file_sweep_finding(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_fact jsonb, p_filing_id uuid
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  fact opencharter_private.verified_sweep_finding;
  head opencharter_private.agent_findings;
  previous_fact opencharter_private.agent_finding_versions;
  filing opencharter_private.agent_finding_filings;
  receipt jsonb;
  recorded_at timestamptz;
  material_change boolean;
begin
  fact := opencharter_private.verify_sweep_finding(p_company_id, p_run_id, p_job_id, p_lease_token, p_fact);
  if p_filing_id is null then raise exception 'Invalid sweep finding filing' using errcode = '22023'; end if;

  select x.* into filing from opencharter_private.agent_finding_filings as x
  where x.company_id = p_company_id and x.id = p_filing_id;
  if found then
    receipt := public.read_sweep_finding_receipt(p_company_id, p_run_id, p_job_id, p_lease_token, p_fact, p_filing_id);
    if receipt is null then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;
    return receipt;
  end if;

  insert into opencharter_private.agent_findings (
    company_id, workspace_scope, source_id, fact_key, version, source_fact_version, severity, last_detected_at
  ) values (
    p_company_id, fact.workspace_scope, fact.source_id, fact.fact_key, 1, fact.fact_version, fact.severity, clock_timestamp()
  )
  on conflict (company_id, workspace_scope, fact_key) do nothing;

  select f.* into strict head from opencharter_private.agent_findings as f
  where f.company_id = p_company_id and f.workspace_scope = fact.workspace_scope and f.fact_key = fact.fact_key
  for no key update of f;
  perform opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  recorded_at := clock_timestamp();

  select v.* into previous_fact from opencharter_private.agent_finding_versions as v
  where (v.company_id, v.finding_id, v.version) = (head.company_id, head.id, head.version);
  -- Only the civil date is material for the same open manual occurrence.
  -- The exact detector version remains on the head and every filing receipt.
  material_change := not found or case fact.workspace_scope
    when 'compliance' then previous_fact.deadline is distinct from fact.deadline
    else previous_fact.fact_version is distinct from fact.fact_version
  end;
  -- Affirmative decisions for one instrument version are immutable. An older
  -- subset cannot supersede a material version already filed for the same term.
  if material_change and jsonb_typeof(previous_fact.fact_version -> 5) = 'array'
    and not ((fact.fact_version -> 5) @> (previous_fact.fact_version -> 5)) then
    raise exception 'Sweep finding unavailable' using errcode = 'P0002';
  end if;
  if material_change then
    if previous_fact.version is not null then head.version := head.version + 1; end if;
    insert into opencharter_private.agent_finding_versions (
      company_id, finding_id, version, fact_version, deadline, proposed_next_step, recorded_at
    ) values (
      head.company_id, head.id, head.version, fact.fact_version, fact.deadline, fact.proposed_next_step, recorded_at
    );
  end if;

  update opencharter_private.agent_findings as f
  set version = head.version, source_fact_version = fact.fact_version,
    severity = case when material_change or fact.severity = 'high'
      then fact.severity else f.severity end,
    last_detected_at = recorded_at,
    dismissed_at = case when not material_change then f.dismissed_at end,
    dismissed_by = case when not material_change then f.dismissed_by end
  where (f.company_id, f.id) = (head.company_id, head.id);

  insert into opencharter_private.agent_finding_filings (
    company_id, id, run_id, job_id, attempt, finding_id, version, source_fact_version, reported_severity, recorded_at
  ) values (
    head.company_id, p_filing_id, p_run_id, p_job_id, fact.attempt, head.id, head.version,
    fact.fact_version, fact.severity, recorded_at
  ) on conflict (company_id, id) do nothing returning * into filing;
  if not found then raise exception 'Sweep finding unavailable' using errcode = 'P0002'; end if;

  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by)
  values (p_company_id, 'agent.finding.filed', 'agent_finding', head.id,
    jsonb_build_object('filing_id', p_filing_id, 'run_id', p_run_id, 'version', head.version,
      'material_change', material_change), fact.actor_id);
  perform opencharter_private.lock_agent_job_lease(p_company_id, p_run_id, p_job_id, p_lease_token);
  return opencharter_private.sweep_finding_receipt(filing, fact);
end;
$$;

revoke all on function
  opencharter_private.verify_sweep_finding(uuid, uuid, uuid, uuid, jsonb),
  opencharter_private.sweep_finding_receipt(
    opencharter_private.agent_finding_filings, opencharter_private.verified_sweep_finding),
  public.check_sweep_finding(uuid, uuid, uuid, uuid, jsonb),
  public.read_sweep_finding_receipt(uuid, uuid, uuid, uuid, jsonb, uuid),
  public.file_sweep_finding(uuid, uuid, uuid, uuid, jsonb, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.check_sweep_finding(uuid, uuid, uuid, uuid, jsonb),
  public.read_sweep_finding_receipt(uuid, uuid, uuid, uuid, jsonb, uuid),
  public.file_sweep_finding(uuid, uuid, uuid, uuid, jsonb, uuid)
to service_role;
