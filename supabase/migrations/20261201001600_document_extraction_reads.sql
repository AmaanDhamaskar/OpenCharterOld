-- These procedures take the verified user identity from the trusted worker,
-- independently of the uploader and the background job's lease.
create function opencharter_private.lock_extraction_read_version(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  membership public.memberships;
  document_title text;
begin
  if p_company_id is null or p_actor_id is null or p_document_id is null or p_version_id is null then
    raise exception 'Company, actor, document and version are required' using errcode = '22023';
  end if;
  membership := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);

  -- Authorize before taking a lock on the document. The share lock serializes
  -- with appends, so a later statement can safely test the head for search.
  select d.title into document_title
  from public.documents as d
  where d.company_id = p_company_id and d.id = p_document_id and not d.privileged
    and opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, d.workspace_scope, false)
    and exists (
      select 1 from public.document_versions as v
      where v.company_id = p_company_id and v.document_id = p_document_id and v.id = p_version_id
    )
  for share of d;
  if not found then
    raise exception 'Extraction version unavailable' using errcode = 'P0002';
  end if;
  return document_title;
end;
$$;

create function opencharter_private.audit_extraction_read(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_purpose text, p_material text
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  accessed_at timestamptz := clock_timestamp();
begin
  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_at, updated_at, created_by)
  values (p_company_id, 'vault.document.read', 'document', p_document_id,
    jsonb_build_object('document_version_id', p_version_id, 'purpose', p_purpose, 'material', p_material),
    accessed_at, accessed_at, p_actor_id);
  if not found then
    raise exception 'Vault access audit unavailable';
  end if;
end;
$$;

create function public.get_document_extraction_status(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  receipt jsonb;
begin
  perform opencharter_private.lock_extraction_read_version(p_company_id, p_actor_id, p_document_id, p_version_id);

  select jsonb_build_object(
    'company_id', p_company_id, 'document_id', p_document_id, 'document_version_id', p_version_id,
    'is_current', p_version_id = (
      select v.id from public.document_versions as v
      where v.company_id = p_company_id and v.document_id = p_document_id order by v.version_number desc limit 1
    ),
    'status', case
      when r.text_status = 'text' then 'ready'
      when r.text_status = 'scanned' then 'empty'
      when j.status in ('queued', 'running') then 'queued'
      when j.status = 'failed' then 'failed'
      else 'unavailable'
    end,
    'page_count', r.page_count, 'proposal_count', r.proposal_count, 'has_pdf', r.pdf_envelope is not null
  ) into receipt
  from (values (p_company_id, p_document_id, p_version_id)) as source(company_id, document_id, document_version_id)
  left join public.document_extraction_jobs as j using (company_id, document_id, document_version_id)
  left join public.document_extraction_results as r
    on j.status = 'succeeded' and (r.company_id, r.document_id, r.document_version_id) =
      (j.company_id, j.document_id, j.document_version_id);
  return receipt;
end;
$$;

create function public.read_document_extraction_derivative(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid, p_purpose text, p_derivative text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  document_title text;
  receipt jsonb;
begin
  if p_purpose is null or p_purpose not in ('review', 'search')
    or p_derivative is null or p_derivative not in ('text', 'suggestions', 'pdf')
    or (p_purpose = 'search' and p_derivative <> 'text') then
    raise exception 'Invalid extraction read purpose or derivative' using errcode = '22023';
  end if;
  document_title := opencharter_private.lock_extraction_read_version(p_company_id, p_actor_id, p_document_id, p_version_id);
  if p_purpose = 'search' and p_version_id is distinct from (
    select v.id from public.document_versions as v
    where v.company_id = p_company_id and v.document_id = p_document_id order by v.version_number desc limit 1
  ) then
    raise exception 'Extraction version unavailable' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'company_id', p_company_id, 'document_id', p_document_id, 'document_version_id', p_version_id,
    'derivative', p_derivative, 'encrypted_payload', material.envelope, 'wrapped_key', k.wrapped_key,
    'page_count', r.page_count, 'text_status', r.text_status
  ) || case when p_purpose = 'search' then jsonb_build_object('title', document_title)
    else jsonb_build_object('proposal_count', r.proposal_count) end into receipt
  from public.document_extraction_results as r
  join public.document_extraction_jobs as j using (company_id, document_id, document_version_id)
  join public.company_keys as k on k.company_id = r.company_id
  cross join lateral (values (case p_derivative when 'text' then r.text_envelope
    when 'suggestions' then r.suggestions_envelope when 'pdf' then r.pdf_envelope end)) as material(envelope)
  where r.company_id = p_company_id and r.document_id = p_document_id and r.document_version_id = p_version_id
    and j.status = 'succeeded' and (p_purpose = 'review' or r.text_status = 'text') and material.envelope is not null;
  if not found then
    raise exception 'Extraction version unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.audit_extraction_read(p_company_id, p_actor_id, p_document_id, p_version_id, p_purpose, p_derivative);
  return receipt;
end;
$$;

create function public.read_document_term_decisions(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  receipt jsonb;
begin
  perform opencharter_private.lock_extraction_read_version(p_company_id, p_actor_id, p_document_id, p_version_id);

  -- The existing constraints allow at most 128 distinct proposal indices per
  -- version, each with at most 16 KiB of ciphertext before Base64url encoding.
  select jsonb_build_object(
    'company_id', p_company_id, 'document_id', p_document_id, 'document_version_id', p_version_id,
    'wrapped_key', k.wrapped_key, 'decisions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'decision_id', td.id, 'proposal_index', td.proposal_index, 'action', td.action,
        'actor_id', td.created_by, 'created_at', td.created_at, 'decision_envelope', td.decision_envelope
      ) order by td.proposal_index)
      from public.document_term_decisions as td
      where td.company_id = p_company_id and td.document_id = p_document_id and td.document_version_id = p_version_id
    ), '[]'::jsonb)
  ) into receipt
  from public.document_extraction_results as r
  join public.document_extraction_jobs as j using (company_id, document_id, document_version_id)
  join public.company_keys as k on k.company_id = r.company_id
  where r.company_id = p_company_id and r.document_id = p_document_id and r.document_version_id = p_version_id
    and j.status = 'succeeded';
  if not found then
    raise exception 'Extraction version unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.audit_extraction_read(p_company_id, p_actor_id, p_document_id, p_version_id, 'review', 'decisions');
  return receipt;
end;
$$;

create function public.list_document_search_candidates(
  p_company_id uuid, p_actor_id uuid, p_after_document_id uuid, p_limit integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  membership public.memberships;
  receipt jsonb;
begin
  if p_company_id is null or p_actor_id is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Company, actor and valid search page size are required' using errcode = '22023';
  end if;
  membership := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);

  -- Choose the latest version before considering eligibility. The previous
  -- version cannot stand in for a queued, failed or scanned head.
  with eligible as materialized (
    select d.id as document_id, head.id as document_version_id
    from public.documents as d
    cross join lateral (
      select v.id from public.document_versions as v
      where v.company_id = d.company_id and v.document_id = d.id order by v.version_number desc limit 1
    ) as head
    join public.document_extraction_jobs as j
      on (j.company_id, j.document_id, j.document_version_id) = (d.company_id, d.id, head.id)
    join public.document_extraction_results as r
      on (r.company_id, r.document_id, r.document_version_id) = (j.company_id, j.document_id, j.document_version_id)
    where d.company_id = p_company_id
      -- Keep an indexable lower bound even when PostgreSQL reuses a generic plan.
      and d.id >= coalesce(p_after_document_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and d.id is distinct from p_after_document_id
      and not d.privileged
      and opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, d.workspace_scope, false)
      and j.status = 'succeeded' and r.text_status = 'text'
    order by d.id limit p_limit + 1
  ), page as (
    select * from eligible order by document_id limit p_limit
  )
  select jsonb_build_object(
    'company_id', p_company_id,
    'items', coalesce(jsonb_agg(to_jsonb(page) order by page.document_id), '[]'::jsonb),
    'next_after_document_id', case when (select count(*) from eligible) > p_limit
      then (select document_id from page order by document_id desc limit 1) end
  ) into receipt from page;
  return receipt;
end;
$$;

revoke all on function
  opencharter_private.lock_extraction_read_version(uuid, uuid, uuid, uuid),
  opencharter_private.audit_extraction_read(uuid, uuid, uuid, uuid, text, text),
  public.get_document_extraction_status(uuid, uuid, uuid, uuid),
  public.read_document_extraction_derivative(uuid, uuid, uuid, uuid, text, text),
  public.read_document_term_decisions(uuid, uuid, uuid, uuid),
  public.list_document_search_candidates(uuid, uuid, uuid, integer)
from public, anon, authenticated, service_role;
grant execute on function
  public.get_document_extraction_status(uuid, uuid, uuid, uuid),
  public.read_document_extraction_derivative(uuid, uuid, uuid, uuid, text, text),
  public.read_document_term_decisions(uuid, uuid, uuid, uuid),
  public.list_document_search_candidates(uuid, uuid, uuid, integer)
to service_role;
