-- Confirm a committed history read against a single release-time resource snapshot.
create function public.verify_agent_history_release(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_request_id uuid, p_verified_claims jsonb,
  p_last_sequence integer, p_run_status text, p_audit_id uuid, p_resources jsonb,
  p_expected_resource_state text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  max_obligations constant integer := 256;
  viewer_expiry bigint;
  saved opencharter_private.agent_runs;
  resource_kind text;
  vault_count integer;
  verified_vault_count integer;
  equity_revision bigint;
  current_equity_revision bigint;
  obligations jsonb;
  obligation_kind text;
  obligation_status text;
  obligation_id uuid;
  obligation_revision integer;
  obligation_count integer;
  receipt jsonb;
  snapshot jsonb := 'null'::jsonb;
  resource_state text;
begin
  perform opencharter_private.require_agent_job_worker();
  if p_request_id is null or p_audit_id is null or p_last_sequence is null or p_last_sequence < 0
    or p_run_status is null or p_run_status not in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
    or p_workspace_scope is null or octet_length(p_workspace_scope) > 32
    or p_task is null or octet_length(p_task) > 32
    or (p_expected_resource_state is not null and (octet_length(p_expected_resource_state) <> 64
      or p_expected_resource_state !~ '^[0-9a-f]{64}$'))
    or jsonb_typeof(p_verified_claims) is distinct from 'object'
    or octet_length(p_verified_claims::text) > 512
    or p_verified_claims - array['sub', 'role', 'is_anonymous', 'session_id', 'exp'] <> '{}'::jsonb
    or jsonb_typeof(p_verified_claims -> 'exp') is distinct from 'number'
    or (p_verified_claims ->> 'exp') !~ '^[1-9][0-9]{0,12}$'
    or jsonb_typeof(p_resources) is distinct from 'object' or octet_length(p_resources::text) > 2048 then
    raise exception 'Invalid agent history release request' using errcode = '22023';
  end if;
  viewer_expiry := (p_verified_claims ->> 'exp')::bigint;
  if viewer_expiry > 9007199254740 then
    raise exception 'Invalid agent history release request' using errcode = '22023';
  end if;

  resource_kind := p_resources ->> 'kind';
  if resource_kind = 'prefix' then
    if p_resources - 'kind' <> '{}'::jsonb then
      raise exception 'Invalid agent history release selection' using errcode = '22023';
    end if;
  elsif resource_kind = 'assistant' then
    if p_task = 'compliance_close'
      or not (p_resources ?& array['vault', 'equity_revision', 'obligations'])
      or p_resources - array['kind', 'vault', 'equity_revision', 'obligations'] <> '{}'::jsonb
      or jsonb_typeof(p_resources -> 'vault') is distinct from 'array'
      or (p_task = 'equity_cap_table') <> (p_resources -> 'equity_revision' <> 'null'::jsonb)
      or (p_task = 'compliance_obligations') <> (p_resources -> 'obligations' <> 'null'::jsonb) then
      raise exception 'Invalid agent history release selection' using errcode = '22023';
    end if;
    vault_count := jsonb_array_length(p_resources -> 'vault');
    if vault_count > 8 or (vault_count > 0 and p_task <> 'vault_read') then
      raise exception 'Invalid agent history release selection' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_resources -> 'vault') as selected(entry)
      where jsonb_typeof(entry) <> 'object'
        or entry - array['document_id', 'version_id'] <> '{}'::jsonb
        or coalesce((entry ->> 'document_id') !~ uuid_pattern, true)
        or coalesce((entry ->> 'version_id') !~ uuid_pattern, true)
    ) or vault_count <> (
      select count(distinct entry ->> 'document_id')
      from jsonb_array_elements(p_resources -> 'vault') as selected(entry)
    ) then
      raise exception 'Invalid agent history release selection' using errcode = '22023';
    end if;
    if p_task = 'equity_cap_table' then
      if jsonb_typeof(p_resources -> 'equity_revision') <> 'string'
        or (p_resources ->> 'equity_revision') !~ '^(0|[1-9][0-9]{0,18})$' then
        raise exception 'Invalid agent history release selection' using errcode = '22023';
      end if;
      equity_revision := (p_resources ->> 'equity_revision')::bigint;
    end if;
    if p_task = 'compliance_obligations' then
      obligations := p_resources -> 'obligations';
      obligation_kind := obligations ->> 'kind';
      obligation_status := obligations ->> 'status';
      if jsonb_typeof(obligations) <> 'object' or not (obligations ? 'status')
        or (obligation_status is not null and obligation_status not in ('open', 'completed')) then
        raise exception 'Invalid agent history release selection' using errcode = '22023';
      end if;
      if obligation_kind = 'exact' then
        if obligations - array['kind', 'status', 'obligation_id', 'revision'] <> '{}'::jsonb
          or obligation_status is null
          or coalesce((obligations ->> 'obligation_id') !~ uuid_pattern, true)
          or jsonb_typeof(obligations -> 'revision') is distinct from 'number'
          or (obligations ->> 'revision') !~ '^[1-9][0-9]{0,9}$' then
          raise exception 'Invalid agent history release selection' using errcode = '22023';
        end if;
        obligation_id := (obligations ->> 'obligation_id')::uuid;
        obligation_revision := (obligations ->> 'revision')::integer;
      elsif obligation_kind is distinct from 'list' or obligations - array['kind', 'status'] <> '{}'::jsonb then
        raise exception 'Invalid agent history release selection' using errcode = '22023';
      end if;
    end if;
  elsif resource_kind = 'closure' then
    if p_task <> 'compliance_close'
      or p_resources - array['kind', 'action_id', 'obligation_id', 'obligation_revision',
        'evidence_document_id', 'evidence_document_version_id'] <> '{}'::jsonb
      or coalesce((p_resources ->> 'action_id') !~ uuid_pattern, true)
      or coalesce((p_resources ->> 'obligation_id') !~ uuid_pattern, true)
      or coalesce((p_resources ->> 'evidence_document_id') !~ uuid_pattern, true)
      or coalesce((p_resources ->> 'evidence_document_version_id') !~ uuid_pattern, true)
      or jsonb_typeof(p_resources -> 'obligation_revision') is distinct from 'number'
      or (p_resources ->> 'obligation_revision') !~ '^[1-9][0-9]{0,9}$' then
      raise exception 'Invalid agent history release selection' using errcode = '22023';
    end if;
    obligation_revision := (p_resources ->> 'obligation_revision')::integer;
  else
    raise exception 'Invalid agent history release selection' using errcode = '22023';
  end if;

  -- Lock in T105 order before taking any resource snapshot. The exact grant,
  -- viewer rows and run remain locked while the independent audit and resource
  -- checks run. The protected journal head and immutable audit remain valid in
  -- the later read-committed statement after any lock wait.
  saved := opencharter_private.lock_agent_history_binding(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    p_workspace_scope, p_task, p_run_id, p_verified_claims, true
  );
  if saved.request_id is distinct from p_request_id or saved.status is distinct from p_run_status
    or viewer_expiry <= extract(epoch from clock_timestamp()) then
    raise exception 'Agent history release unavailable' using errcode = '42501';
  end if;
  perform opencharter_private.agent_history_read_audit(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at,
    p_workspace_scope, p_task, p_run_id, p_verified_claims, p_last_sequence, p_audit_id, true
  );

  if resource_kind = 'closure' then
    -- The T123 lineage statement reads decisions, evidence, jobs and effects in
    -- one MVCC snapshot. No assistant resources belong to a closure request.
    receipt := public.read_agent_history_action_receipts(
      p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_run_id, p_request_id,
      (p_resources ->> 'action_id')::uuid, (p_resources ->> 'obligation_id')::uuid, obligation_revision,
      (p_resources ->> 'evidence_document_id')::uuid, (p_resources ->> 'evidence_document_version_id')::uuid,
      p_verified_claims
    );
    snapshot := receipt;
  elsif resource_kind = 'assistant' then
    -- Resolve bounded indexed heads and immutable review IDs. Opaque state
    -- covers mutable document metadata without returning it.
    with vault as (
      select d.id, jsonb_build_array(d.id, h.id, d.updated_at, d.title, r.page_count,
        r.proposal_count, r.pdf_envelope is not null, coalesce((
          select jsonb_agg(jsonb_build_array(td.proposal_index, td.id) order by td.proposal_index)
          from public.document_term_decisions as td
          where (td.company_id, td.document_id, td.document_version_id) = (d.company_id, d.id, h.id)
        ), '[]'::jsonb)) as state
      from jsonb_to_recordset(p_resources -> 'vault') as selected(document_id uuid, version_id uuid)
      join public.documents as d on d.company_id = p_company_id and d.id = selected.document_id
        and d.workspace_scope = p_workspace_scope and not d.privileged
      cross join lateral (
        select v.id, v.media_type from public.document_versions as v
        where v.company_id = d.company_id and v.document_id = d.id
        order by v.version_number desc limit 1
      ) as h
      join public.document_extraction_jobs as j
        on (j.company_id, j.document_id, j.document_version_id) = (d.company_id, d.id, h.id)
      join public.document_extraction_results as r
        on (r.company_id, r.document_id, r.document_version_id) = (j.company_id, j.document_id, j.document_version_id)
      where h.id = selected.version_id and j.status = 'succeeded' and r.text_status = 'text'
        and h.media_type in ('application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation')
    ), ledger as (
      select case when equity_revision is not null then coalesce((
        select p.ledger_revision from public.equity_postings as p
        where p.company_id = p_company_id order by p.ledger_revision desc limit 1
      ), 0) end as revision
    ), listed as (
      -- Each status scan uses the existing company/status/due-date index.
      select o.id, o.revision, o.due_on, o.status
      from (values ('open'), ('completed')) as filters(status)
      cross join lateral (
        select m.id, m.revision, m.due_on, m.status
        from public.obligations as m
        where obligation_kind = 'list' and m.company_id = p_company_id
          and m.source_type = 'manual' and m.status = filters.status
          and (obligation_status is null or filters.status = obligation_status)
        order by m.due_on, m.id limit max_obligations + 1
      ) as o
      order by o.due_on, o.id limit max_obligations + 1
    ), selected_obligations as (
      select * from listed
      union all
      select o.id, o.revision, o.due_on, o.status
      from public.obligations as o
      where o.company_id = p_company_id and o.id = obligation_id and o.source_type = 'manual'
        and o.status = obligation_status and o.revision = obligation_revision
    )
    select revision, (select count(*) from vault), (select count(*) from selected_obligations),
      jsonb_build_object('equity_revision', revision,
        'vault', (select coalesce(jsonb_agg(v.state order by v.id), '[]'::jsonb) from vault as v),
        'obligations', (select coalesce(jsonb_agg(jsonb_build_array(o.id, o.revision, o.due_on, o.status)
          order by o.due_on, o.id), '[]'::jsonb) from selected_obligations as o))
    into current_equity_revision, verified_vault_count, obligation_count, snapshot
    from ledger;

    if current_equity_revision is distinct from equity_revision or verified_vault_count <> vault_count
      or (obligation_kind = 'exact' and obligation_count <> 1) or obligation_count > max_obligations then
      raise exception 'Agent history release unavailable' using errcode = '42501';
    end if;
  end if;

  resource_state := encode(sha256(convert_to(jsonb_build_array('opencharter.history.release.v1',
    p_company_id, p_run_id, p_request_id, p_audit_id, p_last_sequence, p_run_status, p_resources, snapshot)::text,
    'UTF8')), 'hex');
  if (p_expected_resource_state is not null and resource_state <> p_expected_resource_state) then
    raise exception 'Agent history release unavailable' using errcode = '42501';
  end if;

  -- Locks prevent authority changes, but the session and proposal windows can elapse.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  if viewer_expiry <= extract(epoch from clock_timestamp()) or exists (
    select 1 from jsonb_array_elements(receipt -> 'actions') as a(entry)
    where entry ->> 'status' in ('pending', 'approved', 'unavailable')
      and (entry ->> 'expires_at')::timestamptz <= clock_timestamp()
  ) then
    raise exception 'Agent history release unavailable' using errcode = '42501';
  end if;

  return jsonb_build_object('company_id', p_company_id, 'run_id', p_run_id, 'request_id', p_request_id,
    'audit_id', p_audit_id, 'last_sequence', p_last_sequence, 'run_status', p_run_status,
    'resource_state', resource_state, 'closure_receipt', receipt);
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'Invalid agent history release selection' using errcode = '22023';
end;
$$;

revoke all on function public.verify_agent_history_release(
  uuid, uuid, uuid, timestamptz, text, text, uuid, uuid, jsonb, integer, text, uuid, jsonb, text
) from public, anon, authenticated, service_role;

grant execute on function public.verify_agent_history_release(
  uuid, uuid, uuid, timestamptz, text, text, uuid, uuid, jsonb, integer, text, uuid, jsonb, text
) to service_role;
