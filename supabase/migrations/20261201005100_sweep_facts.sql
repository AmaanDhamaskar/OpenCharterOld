-- These operations consume the existing job and invocation. No sweep grants are minted here.
create function opencharter_private.lock_sweep_fact_owner(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_invocation_id uuid, p_fence uuid
)
returns opencharter_private.agent_runs
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  target opencharter_private.agent_runs;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_company_id is null or p_run_id is null or p_job_id is null or p_lease_token is null
    or p_invocation_id is null or p_fence is null then
    raise exception 'Invalid sweep fact request' using errcode = '22023';
  end if;

  -- Match the producer's company-first lock order and fence Equity appends.
  select r.* into target
  from opencharter_private.agent_runs as r
  join opencharter_private.agent_jobs as j on j.company_id = r.company_id and j.run_id = r.id
  where r.company_id = p_company_id and r.id = p_run_id and j.id = p_job_id
    and r.run_kind = j.kind
    and ((r.workspace_scope, r.task, j.kind) = ('equity', 'record_integrity', 'record_integrity_sweep')
      or (r.workspace_scope, r.task, j.kind) = ('compliance', 'compliance_deadlines', 'compliance_sweep'));
  if not found then raise exception 'Sweep facts unavailable' using errcode = 'P0002'; end if;

  if target.workspace_scope = 'equity' then
    perform 1 from public.companies as c where c.id = p_company_id for share of c;
  end if;
  -- T77 checks the exact live T30 lease and T83 enrollment before checking the fence.
  perform opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
  );
  return target;
end;
$$;

-- Filter while using the same MVCC snapshot as the facts. NULL denotes a full scan.
create function opencharter_private.sweep_fact_targets(p_company_id uuid, p_run_id uuid, p_scope text)
returns opencharter_private.sweep_target[]
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select array(
    select row(t.kind, t.id)::opencharter_private.sweep_target
    from unnest(opencharter_private.eligible_sweep_targets(p_company_id, p_scope, batch.targets)) as t
    where t.kind <> 'obligation' or exists (
      select 1 from public.obligations as o
      where o.company_id = p_company_id and o.id = t.id and o.status = 'open' and o.source_type = 'manual'
    )
    order by t.kind, t.id
  )
  from opencharter_private.sweep_run_targets as batch
  where batch.company_id = p_company_id and batch.run_id = p_run_id;
$$;

create function opencharter_private.compliance_sweep_fact_page(
  p_company_id uuid, p_targets opencharter_private.sweep_target[], p_offset integer, p_limit integer
)
returns table (item_count integer, state_digest text, items jsonb)
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  with scoped as materialized (
    select o.id, o.revision, o.due_on, o.rule_reference, o.source_citation, o.last_reviewed_on,
      coalesce(m.role::text, 'admin') as reviewer_role
    from public.obligations as o
    left join public.memberships as m on m.company_id = o.company_id and m.user_id = o.owner_id
      and opencharter_private.vault_scope_visible(m.role, m.workspace_scopes, 'compliance', false)
      and exists (
        select 1 from auth.users as u where u.id = m.user_id and u.email_confirmed_at is not null
          and u.is_anonymous is false and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= statement_timestamp())
      )
    where o.company_id = p_company_id and o.status = 'open' and o.source_type = 'manual'
      and (p_targets is null or row('obligation', o.id)::opencharter_private.sweep_target = any(p_targets))
    order by o.id limit 5001
  ), page as (
    select * from scoped order by id offset p_offset limit p_limit
  )
  select count(*)::integer,
    encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(id, revision, reviewer_role) order by id),
      '[]'::jsonb)::text, 'UTF8')), 'hex'),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'companyId', p_company_id, 'obligationId', p.id, 'workspace', 'compliance', 'privileged', false,
      'sourceType', 'manual', 'status', 'open', 'revision', p.revision, 'dueOn', to_char(p.due_on, 'YYYY-MM-DD'),
      'reviewerRole', p.reviewer_role, 'ruleReference', p.rule_reference, 'sourceCitation', p.source_citation,
      'lastReviewedOn', to_char(p.last_reviewed_on, 'YYYY-MM-DD')
    ) order by p.id), '[]'::jsonb) from page as p)
  from scoped;
$$;

-- Review decisions are immutable. Their ordered IDs include dismissals and bind
-- all review receipts without opening encrypted material or relying on a timestamp.
create function opencharter_private.sweep_review_digest(p_company_id uuid, p_document_id uuid, p_version_id uuid)
returns text
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select encode(sha256(convert_to(jsonb_agg(d.id order by d.proposal_index)::text, 'UTF8')), 'hex')
  from public.document_term_decisions as d
  where d.company_id = p_company_id and d.document_id = p_document_id and d.document_version_id = p_version_id
    and exists (
      select 1 from public.document_extraction_results as r
      join public.document_extraction_jobs as j using (company_id, document_id, document_version_id)
      where r.company_id = p_company_id and r.document_id = p_document_id and r.document_version_id = p_version_id
        and j.status = 'succeeded' and r.text_status = 'text'
    )
  having bool_or(d.action in ('confirm', 'correct'));
$$;

create function opencharter_private.equity_sweep_fact_page(
  p_company_id uuid, p_targets opencharter_private.sweep_target[], p_offset integer, p_limit integer
)
returns table (item_count integer, ledger_revision text, valid boolean, state_digest text, items jsonb)
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  with ledger as materialized (
    select o.id, o.posting_id, o.ledger_revision, o.position, o.ocf_id, o.object_type,
      opencharter_private.is_equity_evidence_transaction(o.object_type) as is_transaction
    from public.ocf_objects as o where o.company_id = p_company_id
    order by o.ledger_revision, o.position limit 5001
  ), approvals as materialized (
    select j.id, p.evidence
    from (select distinct posting_id from ledger) as batch
    join public.equity_postings as j on j.company_id = p_company_id and j.id = batch.posting_id
    join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
      and a.request_id = j.request_id and a.decision = 'approve'
      and a.decided_by = j.approved_by and a.decided_at = j.approved_at
    join public.equity_proposals as p on p.company_id = a.company_id and p.id = a.request_id
      and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
      and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
  ), links as materialized (
    select a.id as posting_id, l.transaction_id collate "C" as transaction_id,
      l.kind, l.document_id, l.document_version_id
    from approvals as a cross join lateral jsonb_to_recordset(a.evidence)
      as l(transaction_id text, kind text, document_id uuid, document_version_id uuid)
  ), instruments as materialized (
    -- Match T32's source check before testing the linked version against the head.
    select l.document_id, l.document_version_id, count(*) = 1 as unique_link,
      h.id = l.document_version_id and opencharter_private.sweep_evidence_media(h.media_type) as is_current
    from links as l
    join public.documents as d on d.company_id = p_company_id and d.id = l.document_id
      and d.workspace_scope = 'equity' and not d.privileged
    join public.document_versions as linked on linked.company_id = d.company_id
      and linked.document_id = d.id and linked.id = l.document_version_id
    cross join lateral (
      select v.id, v.media_type from public.document_versions as v
      where v.company_id = d.company_id and v.document_id = d.id
      order by v.version_number desc limit 1
    ) as h
    where l.kind = 'instrument'
    group by l.document_id, l.document_version_id, h.id, h.media_type
  ), scoped as materialized (
    select r.*, a.id is not null as approved, c.document_id is not null as consent_linked,
      case when i.document_id is null then 'missing'
        when v.is_current then 'current' else 'unavailable' end as instrument_status,
      i.document_id is not null and v.document_id is null as suppress_instrument_finding,
      case when v.is_current then v.document_id end as document_id,
      case when v.is_current then v.document_version_id end as document_version_id,
      v.is_current and v.unique_link as unique_link,
      r.is_transaction and (p_targets is null
        or row('equity_posting', r.posting_id)::opencharter_private.sweep_target = any(p_targets)
        or coalesce(row('evidence_document', c.document_id)::opencharter_private.sweep_target = any(p_targets), false)
        or coalesce(row('evidence_document', i.document_id)::opencharter_private.sweep_target = any(p_targets), false)
      ) as selected
    from ledger as r
    left join approvals as a on a.id = r.posting_id
    left join links as i on r.is_transaction and i.posting_id = r.posting_id
      and i.transaction_id = r.ocf_id and i.kind = 'instrument'
    left join links as c on r.is_transaction and c.posting_id = r.posting_id
      and c.transaction_id = r.ocf_id and c.kind = 'consent'
    left join instruments as v on v.document_id = i.document_id and v.document_version_id = i.document_version_id
  ), reviewed as materialized (
    select s.*,
      case when s.selected and s.unique_link and s.object_type = 'TX_CONVERTIBLE_ISSUANCE' then
        opencharter_private.sweep_review_digest(p_company_id, s.document_id, s.document_version_id)
      end as review_digest
    from scoped as s
  ), page as (
    select * from reviewed order by ledger_revision, position offset p_offset limit p_limit
  ), head as (
    select coalesce(max(j.ledger_revision), 0) as revision
    from public.equity_postings as j where j.company_id = p_company_id
  )
  select count(*)::integer, (select revision::text from head),
    coalesce(bool_and(approved), true) and coalesce(max(r.ledger_revision), 0) = (select revision from head),
    encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(
      id, selected, consent_linked, instrument_status, suppress_instrument_finding,
      document_id, document_version_id, review_digest
    ) order by r.ledger_revision, r.position), '[]'::jsonb)::text, 'UTF8')), 'hex'),
    (select coalesce(jsonb_agg(jsonb_build_object(
      'row', jsonb_build_object('company_id', p_company_id, 'id', p.id, 'ledger_revision', p.ledger_revision::text,
        'position', p.position, 'ocf_id', p.ocf_id, 'object_type', p.object_type, 'source', o.source, 'payload', o.payload),
      'transaction', case when p.is_transaction then jsonb_build_object(
        'selected', p.selected, 'consent_linked', p.consent_linked, 'instrument_status', p.instrument_status,
        'suppress_instrument_finding', p.suppress_instrument_finding, 'instrument', case when p.document_id is not null then
          jsonb_build_object('document_id', p.document_id, 'document_version_id', p.document_version_id) end,
        'review_available', p.review_digest is not null
      ) end
    ) order by p.ledger_revision, p.position), '[]'::jsonb)
    from page as p join public.ocf_objects as o on o.company_id = p_company_id and o.id = p.id)
  from reviewed as r;
$$;

create function public.read_sweep_facts(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_invocation_id uuid, p_fence uuid,
  p_offset integer default 0, p_limit integer default 50, p_expected_revision text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  target opencharter_private.agent_runs;
  result record;
  targets opencharter_private.sweep_target[];
  ledger_revision text;
  revision text;
  next_offset integer;
  binding jsonb;
begin
  target := opencharter_private.lock_sweep_fact_owner(
    p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence
  );
  if p_offset is null or p_offset not between 0 and 4999 or p_limit is null or p_limit not between 1 and 250
    or (p_offset <> 0 and p_expected_revision is null)
    or (p_expected_revision is not null and
      (length(p_expected_revision) <> 64 or p_expected_revision collate "C" !~ '^[0-9a-f]{64}$')) then
    raise exception 'Invalid sweep fact page' using errcode = '22023';
  end if;

  if target.workspace_scope = 'equity' then
    select p.*, t.value into result
    from opencharter_private.sweep_fact_targets(p_company_id, p_run_id, target.workspace_scope) as t(value)
    cross join lateral opencharter_private.equity_sweep_fact_page(p_company_id, t.value, p_offset, p_limit) as p;
    ledger_revision := result.ledger_revision;
  else
    select p.*, t.value, true as valid into result
    from opencharter_private.sweep_fact_targets(p_company_id, p_run_id, target.workspace_scope) as t(value)
    cross join lateral opencharter_private.compliance_sweep_fact_page(p_company_id, t.value, p_offset, p_limit) as p;
  end if;

  select jsonb_build_object('company_id', target.company_id, 'run_id', target.id, 'job_id', p_job_id,
    'invocation_id', p_invocation_id, 'actor_id', target.actor_id, 'membership_id', target.membership_id,
    'membership_updated_at', target.membership_updated_at, 'role', m.role, 'workspace_scopes', m.workspace_scopes,
    'workspace', target.workspace_scope, 'task', target.task, 'job_kind', j.kind, 'attempt', j.attempt,
    'schedule_id', target.sweep_schedule_id, 'schedule_version', target.sweep_schedule_version::text)
  into strict binding
  from opencharter_private.agent_jobs as j
  join public.memberships as m on m.company_id = j.company_id and m.id = target.membership_id
    and m.user_id = target.actor_id and m.updated_at = target.membership_updated_at
  where j.company_id = p_company_id and j.run_id = p_run_id and j.id = p_job_id;
  targets := result.value;
  revision := encode(sha256(convert_to(jsonb_build_array(binding, targets, ledger_revision,
    result.state_digest)::text, 'UTF8')), 'hex');

  if result.item_count > 5000 or octet_length(result.items::text) > 12582912 then
    raise exception 'Sweep fact limit exceeded' using errcode = '54000';
  end if;
  if result.valid is distinct from true
    or (p_expected_revision is not null and p_expected_revision <> revision)
    or (p_offset > 0 and p_offset >= result.item_count)
    or jsonb_array_length(result.items) <> least(p_limit, result.item_count - p_offset) then
    raise exception 'Sweep facts unavailable' using errcode = 'P0002';
  end if;
  if p_offset + p_limit < result.item_count then next_offset := p_offset + p_limit; end if;

  perform opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
  );
  return binding || jsonb_build_object('revision', revision, 'ledger_revision', ledger_revision, 'targets', targets,
    'offset', p_offset, 'next_offset', next_offset, 'complete', next_offset is null, 'items', result.items);
end;
$$;

-- Resolve the review coordinate through the pinned detector page. The caller
-- supplies no resource ID, workspace, actor, read purpose or generic table.
create function public.read_sweep_instrument_review(
  p_company_id uuid, p_run_id uuid, p_job_id uuid, p_lease_token uuid, p_invocation_id uuid, p_fence uuid,
  p_offset integer, p_expected_revision text, p_material text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  page jsonb;
  evidence jsonb;
  actor uuid;
  document uuid;
  version uuid;
  receipt jsonb;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_expected_revision is null or p_material is null or p_material not in ('status', 'text', 'suggestions', 'decisions') then
    raise exception 'Invalid sweep review request' using errcode = '22023';
  end if;

  page := public.read_sweep_facts(p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence,
    p_offset, 1, p_expected_revision);
  evidence := page #> '{items,0,transaction}';
  if page ->> 'workspace' <> 'equity' or evidence -> 'review_available' is distinct from 'true'::jsonb then
    raise exception 'Sweep facts unavailable' using errcode = 'P0002';
  end if;
  actor := (page ->> 'actor_id')::uuid;
  document := (evidence #>> '{instrument,document_id}')::uuid;
  version := (evidence #>> '{instrument,document_version_id}')::uuid;

  -- Appends and term decisions take the conflicting document lock.
  perform opencharter_private.lock_extraction_read_version(p_company_id, actor, document, version);
  perform public.read_sweep_facts(p_company_id, p_run_id, p_job_id, p_lease_token, p_invocation_id, p_fence,
    p_offset, 1, p_expected_revision);
  if p_material = 'status' then
    receipt := public.get_document_extraction_status(p_company_id, actor, document, version);
  elsif p_material = 'decisions' then
    receipt := public.read_document_term_decisions(p_company_id, actor, document, version);
  else
    receipt := public.read_document_extraction_derivative(p_company_id, actor, document, version, 'review', p_material);
  end if;
  perform opencharter_private.lock_agent_invocation(
    p_company_id, p_run_id, p_invocation_id, p_fence, null, p_job_id, p_lease_token
  );
  return receipt;
end;
$$;

revoke all on function
  opencharter_private.lock_sweep_fact_owner(uuid, uuid, uuid, uuid, uuid, uuid),
  opencharter_private.sweep_fact_targets(uuid, uuid, text),
  opencharter_private.compliance_sweep_fact_page(uuid, opencharter_private.sweep_target[], integer, integer),
  opencharter_private.sweep_review_digest(uuid, uuid, uuid),
  opencharter_private.equity_sweep_fact_page(uuid, opencharter_private.sweep_target[], integer, integer),
  public.read_sweep_facts(uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, text),
  public.read_sweep_instrument_review(uuid, uuid, uuid, uuid, uuid, uuid, integer, text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.read_sweep_facts(uuid, uuid, uuid, uuid, uuid, uuid, integer, integer, text),
  public.read_sweep_instrument_review(uuid, uuid, uuid, uuid, uuid, uuid, integer, text, text)
to service_role;
