-- Older term filings lack a verified full manifest. A new filing ID is needed
-- to refresh the finding. Legacy receipts cannot prove the complete manifest.
alter table opencharter_private.agent_findings
  add column review_decision_ids jsonb check (jsonb_typeof(review_decision_ids) = 'array');
alter table opencharter_private.agent_finding_filings
  add column review_decision_ids jsonb check (jsonb_typeof(review_decision_ids) = 'array');

create or replace function public.read_sweep_finding_receipt(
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
    and x.source_fact_version = fact.fact_version
    and x.review_decision_ids is not distinct from (p_fact -> 'review_decision_ids');
  if not found then return null; end if;
  return opencharter_private.sweep_finding_receipt(filing, fact);
end;
$$;

create or replace function public.file_sweep_finding(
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

  -- T32 verified this complete manifest while holding the instrument document lock.
  -- Keep it separate from the cited subset that determines material identity.
  update opencharter_private.agent_findings as f
  set version = head.version, source_fact_version = fact.fact_version,
    review_decision_ids = p_fact -> 'review_decision_ids',
    severity = case when material_change or fact.severity = 'high'
      then fact.severity else f.severity end,
    last_detected_at = recorded_at,
    dismissed_at = case when not material_change then f.dismissed_at end,
    dismissed_by = case when not material_change then f.dismissed_by end
  where (f.company_id, f.id) = (head.company_id, head.id);

  insert into opencharter_private.agent_finding_filings (
    company_id, id, run_id, job_id, attempt, finding_id, version, source_fact_version,
    review_decision_ids, reported_severity, recorded_at
  ) values (
    head.company_id, p_filing_id, p_run_id, p_job_id, fact.attempt, head.id, head.version,
    fact.fact_version, p_fact -> 'review_decision_ids', fact.severity, recorded_at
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

-- Only eligible, undismissed heads contribute to a page. The ID never moves
-- within its workspace when a duplicate is filed or a material version changes.
create index agent_findings_page_order
  on opencharter_private.agent_findings (company_id, workspace_scope, id)
  where dismissed_at is null;

create function opencharter_private.require_finding_access(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_dismiss boolean
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if p_workspace_scope is null or p_workspace_scope not in ('equity', 'compliance') then
    raise exception 'Unsupported finding workspace' using errcode = '22023';
  end if;
  if p_dismiss and p_workspace_scope = 'equity' then
    -- Counsel and finance have read-only Equity access. Check the claimed
    -- grant before waiting, then validate it under the existing authority locks.
    -- T23 can append a posting only under the company write lock.
    perform 1 from public.companies as c
    where c.id = p_company_id and auth.jwt() ->> 'sub' = p_actor_id::text
      and exists (
        select 1 from public.memberships as m
        where m.company_id = c.id and m.user_id = p_actor_id
          and m.id = p_membership_id and m.updated_at = p_membership_updated_at
          and (m.role = 'admin' or (m.role = 'member' and 'equity' = any(m.workspace_scopes)))
      )
    for share of c;
    if not found then raise exception 'Finding authority unavailable' using errcode = '42501'; end if;
  end if;

  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope,
    case p_workspace_scope when 'equity' then 'equity_cap_table' else 'compliance_obligations' end,
    p_lock_company => p_dismiss and p_workspace_scope = 'compliance'
  );
  if p_dismiss and p_workspace_scope = 'equity' and not exists (
    select 1 from public.memberships as m where m.company_id = p_company_id
      and m.id = p_membership_id and m.role in ('admin', 'member')
  ) then
    raise exception 'Finding authority unavailable' using errcode = '42501';
  end if;
end;
$$;

-- Reuse the posting identity checked by T32. The approved manifest and the
-- posted row are immutable. The linked Vault head and its reviews can change.
create function opencharter_private.read_finding_posting(p_head opencharter_private.agent_findings)
returns table (
  posting_id uuid, ocf_id text, ledger_revision bigint, ledger_position integer,
  consent_linked boolean, instrument_id uuid, instrument_version_id uuid
)
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select o.posting_id, o.ocf_id, o.ledger_revision, o.position,
    count(e.document_id) filter (where e.kind = 'consent') > 0,
    (array_agg(e.document_id) filter (where e.kind = 'instrument'))[1],
    (array_agg(e.document_version_id) filter (where e.kind = 'instrument'))[1]
  from public.ocf_objects as o
  join public.equity_postings as j on j.company_id = o.company_id and j.id = o.posting_id
  join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
    and a.request_id = j.request_id and a.decision = 'approve'
    and a.decided_by = j.approved_by and a.decided_at = j.approved_at
  join public.equity_proposals as p on p.company_id = a.company_id and p.id = a.request_id
    and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
    and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
  left join lateral jsonb_to_recordset(p.evidence)
    as e(transaction_id text, kind text, document_id uuid, document_version_id uuid)
    on e.transaction_id collate "C" = o.ocf_id
  where o.company_id = p_head.company_id and o.id = p_head.source_id
    and p_head.workspace_scope = 'equity' and opencharter_private.is_equity_evidence_transaction(o.object_type)
  group by o.company_id, o.id;
$$;

create function opencharter_private.current_finding_source(p_head opencharter_private.agent_findings)
returns table (kind text, term_field text, document_id uuid, document_version_id uuid)
language plpgsql stable
set search_path = pg_catalog, pg_temp
as $$
declare
  posting record;
  latest_version uuid;
  eligible_media boolean;
begin
  if p_head.workspace_scope = 'compliance' then
    return query
    select 'manual_deadline'::text, null::text, null::uuid, null::uuid
    from public.obligations as o
    where o.company_id = p_head.company_id and o.id = p_head.source_id
      and o.status = 'open' and o.source_type = 'manual'
      and p_head.fact_key = concat_ws(':', 'compliance', 'manual_deadline', o.company_id, o.id)
      and p_head.source_fact_version = to_jsonb(o.revision::text || ':' || to_char(o.due_on, 'YYYY-MM-DD'));
    return;
  end if;

  kind := split_part(p_head.fact_key, ':', 4);
  if kind not in ('corporate_consent_missing', 'instrument_evidence_missing', 'instrument_evidence_unavailable',
      'signature_evidence_missing', 'instrument_term_mismatch') then
    return;
  end if;
  if kind = 'instrument_term_mismatch' then
    term_field := split_part(p_head.fact_key, ':', 5);
    if term_field not in ('amount', 'valuationCap') then return; end if;
  end if;
  if p_head.fact_key is distinct from concat_ws(':', 'equity', p_head.company_id, p_head.source_id, kind, term_field) then
    return;
  end if;

  select * into posting from opencharter_private.read_finding_posting(p_head);
  if not found or p_head.source_fact_version -> 0 is distinct from to_jsonb(posting.ledger_revision::text)
    or p_head.source_fact_version -> 1 is distinct from to_jsonb(posting.ledger_position) then
    return;
  end if;
  if kind = 'corporate_consent_missing' then
    if not posting.consent_linked then return next; end if;
    return;
  elsif kind = 'instrument_evidence_missing' then
    if posting.instrument_id is null then return next; end if;
    return;
  end if;

  select v.id, opencharter_private.sweep_evidence_media(v.media_type) into latest_version, eligible_media
  from public.documents as d
  join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
  where d.company_id = p_head.company_id and d.id = posting.instrument_id
    and d.workspace_scope = 'equity' and not d.privileged
    and exists (select 1 from public.document_versions as linked
      where linked.company_id = d.company_id and linked.document_id = d.id and linked.id = posting.instrument_version_id)
  order by v.version_number desc limit 1;
  if not found then return; end if;

  if kind = 'instrument_evidence_unavailable' then
    -- This fact describes a posted ledger row. Its inaccessible instrument is
    -- never a citation and must not contribute a document or version ID.
    if latest_version <> posting.instrument_version_id or not eligible_media then return next; end if;
    return;
  end if;
  if latest_version <> posting.instrument_version_id or not eligible_media
    or p_head.source_fact_version -> 2 is distinct from to_jsonb(posting.instrument_id)
    or p_head.source_fact_version -> 3 is distinct from to_jsonb(latest_version) then
    return;
  end if;

  if kind = 'instrument_term_mismatch' then
    -- The ordered manifest includes every decision, including dismissals.
    -- Exact equality survives wall-clock changes and fails closed for old filings.
    if p_head.review_decision_ids is null
      or p_head.review_decision_ids is distinct from (
        select jsonb_agg(d.id order by d.proposal_index)
        from public.document_term_decisions as d
        where d.company_id = p_head.company_id and d.document_id = posting.instrument_id
          and d.document_version_id = latest_version
      )
      or exists (
        select 1 from public.equity_postings as j
        join public.equity_proposals as p on p.company_id = j.company_id and p.id = j.request_id
        cross join lateral jsonb_to_recordset(p.evidence)
          as e(transaction_id text, kind text, document_version_id uuid)
        where j.company_id = p_head.company_id and e.kind = 'instrument' and e.document_version_id = latest_version
          and (j.id <> posting.posting_id or e.transaction_id collate "C" <> posting.ocf_id)
      ) then
      return;
    end if;
  end if;
  document_id := posting.instrument_id;
  document_version_id := latest_version;
  return next;
end;
$$;

create function public.list_workspace_findings(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_limit integer default 25, p_after_finding_id uuid default null
)
returns table (
  company_id uuid, workspace_scope text, finding_id uuid, version integer, kind text, term_field text,
  source_id uuid, document_id uuid, document_version_id uuid, deadline date,
  severity text, proposed_next_step text, last_detected_at timestamptz
)
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
begin
  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, false);
  if p_limit is null or p_limit not between 1 and 50 then
    raise exception 'Invalid finding page size' using errcode = '22023';
  end if;

  -- Check sources and form the page in one snapshot. Only visible findings
  -- supply a cursor. Treat an input cursor as an ordering bound, with no lookup.
  return query
  select f.company_id, f.workspace_scope, f.id, f.version, source.kind, source.term_field,
    f.source_id, source.document_id, source.document_version_id, v.deadline,
    f.severity, v.proposed_next_step, f.last_detected_at
  from opencharter_private.agent_findings as f
  join opencharter_private.agent_finding_versions as v
    on (v.company_id, v.finding_id, v.version) = (f.company_id, f.id, f.version)
  cross join lateral opencharter_private.current_finding_source(f) as source
  where f.company_id = p_company_id and f.workspace_scope = p_workspace_scope
    and f.dismissed_at is null and (p_after_finding_id is null or f.id > p_after_finding_id)
  order by f.id
  limit p_limit;

  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, false);
end;
$$;

create function public.dismiss_workspace_finding(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_finding_id uuid, p_version integer
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  head opencharter_private.agent_findings;
  physical_source_id uuid;
  linked_instrument_id uuid;
begin
  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, true);
  if p_finding_id is null or p_version is null or p_version < 1 then
    raise exception 'Exact finding version required' using errcode = '22023';
  end if;

  select f.* into head from opencharter_private.agent_findings as f
  where f.company_id = p_company_id and f.workspace_scope = p_workspace_scope
    and f.id = p_finding_id and f.version = p_version;
  if not found then raise exception 'Finding unavailable' using errcode = 'P0002'; end if;
  physical_source_id := head.source_id;

  -- Match T32's source-before-finding order. The Vault document lock fences
  -- both appends and reviews. The obligation lock fences edits and closure.
  if p_workspace_scope = 'compliance' then
    perform 1 from public.obligations as o
    where o.company_id = p_company_id and o.id = physical_source_id
      and o.source_type = 'manual' and o.status = 'open'
    for share of o;
    if not found then raise exception 'Finding unavailable' using errcode = 'P0002'; end if;
  elsif split_part(head.fact_key, ':', 4) in (
    'instrument_evidence_unavailable', 'signature_evidence_missing', 'instrument_term_mismatch'
  ) then
    select p.instrument_id into linked_instrument_id from opencharter_private.read_finding_posting(head) as p;
    perform 1 from public.documents as d
    where d.company_id = p_company_id and d.id = linked_instrument_id
      and d.workspace_scope = 'equity' and not d.privileged
    for share of d;
    if not found then raise exception 'Finding unavailable' using errcode = 'P0002'; end if;
  end if;

  select f.* into head from opencharter_private.agent_findings as f
  where f.company_id = p_company_id and f.workspace_scope = p_workspace_scope
    and f.id = p_finding_id and f.version = p_version and f.source_id = physical_source_id
  for no key update of f;
  if not found then raise exception 'Finding unavailable' using errcode = 'P0002'; end if;

  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, true);
  if not exists (select 1 from opencharter_private.current_finding_source(head))
    or (head.dismissed_at is not null and head.dismissed_by is distinct from p_actor_id) then
    raise exception 'Finding unavailable' using errcode = 'P0002';
  end if;

  if head.dismissed_at is null then
    head.dismissed_at := clock_timestamp();
    update opencharter_private.agent_findings as f
    set dismissed_at = head.dismissed_at, dismissed_by = p_actor_id
    where f.company_id = p_company_id and f.id = p_finding_id;
    insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by, created_at, updated_at)
    values (p_company_id, 'agent.finding.dismissed', 'agent_finding', p_finding_id,
      jsonb_build_object('workspace', p_workspace_scope, 'version', p_version),
      p_actor_id, head.dismissed_at, head.dismissed_at);
  end if;

  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, true);
  return jsonb_build_object('company_id', p_company_id, 'workspace_scope', p_workspace_scope,
    'finding_id', p_finding_id, 'version', p_version, 'dismissed_by', p_actor_id, 'dismissed_at', head.dismissed_at);
end;
$$;

revoke all on function
  opencharter_private.require_finding_access(uuid, uuid, uuid, timestamptz, text, boolean),
  opencharter_private.read_finding_posting(opencharter_private.agent_findings),
  opencharter_private.current_finding_source(opencharter_private.agent_findings),
  public.list_workspace_findings(uuid, uuid, uuid, timestamptz, text, integer, uuid),
  public.dismiss_workspace_finding(uuid, uuid, uuid, timestamptz, text, uuid, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.list_workspace_findings(uuid, uuid, uuid, timestamptz, text, integer, uuid),
  public.dismiss_workspace_finding(uuid, uuid, uuid, timestamptz, text, uuid, integer)
to authenticated;
