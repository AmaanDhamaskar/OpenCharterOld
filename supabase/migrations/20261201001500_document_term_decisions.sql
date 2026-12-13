-- Bind a decision to an extraction result for the exact source document and version.
alter table public.document_extraction_results add constraint document_extraction_results_source_key
  unique (company_id, document_id, document_version_id);

create table public.document_term_decisions (
  company_id uuid not null,
  id uuid not null,
  document_id uuid not null,
  document_version_id uuid not null,
  proposal_index integer not null check (proposal_index between 0 and 127),
  action text not null check (action in ('confirm', 'correct', 'dismiss')),
  decision_envelope jsonb not null check (
    coalesce(opencharter_private.extraction_envelope_bytes(decision_envelope) between 3 and 16384, false)
  ),
  created_by uuid not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (company_id, id),
  unique (company_id, document_id, document_version_id, proposal_index),
  foreign key (company_id, document_id, document_version_id)
    references public.document_extraction_results (company_id, document_id, document_version_id)
);

alter table public.document_term_decisions enable row level security;
revoke all on public.document_term_decisions from public, anon, authenticated, service_role;
create policy document_term_decisions_read on public.document_term_decisions
  for select to authenticated using (false);
create policy document_term_decisions_create on public.document_term_decisions
  for insert to authenticated with check (false);
create policy document_term_decisions_change on public.document_term_decisions
  for update to authenticated using (false) with check (false);
create policy document_term_decisions_remove on public.document_term_decisions
  for delete to authenticated using (false);

create trigger document_term_decisions_append_only after update or delete on public.document_term_decisions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger document_term_decisions_no_truncate before truncate on public.document_term_decisions
  for each statement execute function opencharter_private.reject_history_mutation();

create function public.record_document_term_decision(
  p_company_id uuid, p_actor_id uuid, p_document_id uuid, p_version_id uuid,
  p_decision_id uuid, p_proposal_index integer, p_action text, p_decision_envelope jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  membership public.memberships;
  document_scope text;
  decided_at timestamptz;
begin
  if p_company_id is null or p_actor_id is null or p_document_id is null or p_version_id is null
    or p_decision_id is null or p_proposal_index is null or p_proposal_index not between 0 and 127
    or p_action is null or p_action not in ('confirm', 'correct', 'dismiss') then
    raise exception 'Invalid term decision' using errcode = '22023';
  end if;

  begin
    membership := opencharter_private.lock_vault_actor(p_company_id, p_actor_id);
    -- Verify immutable access fields before taking a lock that could expose the document to a denied actor.
    select d.workspace_scope into document_scope from public.documents as d
    where d.company_id = p_company_id and d.id = p_document_id and not d.privileged;
    if not found then
      raise exception 'Term proposal unavailable' using errcode = 'P0002';
    end if;
    perform opencharter_private.require_vault_write_scope(membership, document_scope, false);
  exception when insufficient_privilege then
    raise exception 'Term proposal unavailable' using errcode = 'P0002';
  end;

  -- Serialize with version appends before testing the head. Appends update this tuple,
  -- which also fences a decision waiting on an append at repeatable read.
  perform 1 from public.documents as d
  where d.company_id = p_company_id and d.id = p_document_id
    and d.workspace_scope = document_scope and not d.privileged
  for no key update;
  if not found then
    raise exception 'Term proposal unavailable' using errcode = 'P0002';
  end if;

  perform 1 from public.document_extraction_results as r
  join public.document_extraction_jobs as j using (company_id, document_id, document_version_id)
  where r.company_id = p_company_id and r.document_id = p_document_id and r.document_version_id = p_version_id
    and j.status = 'succeeded' and r.text_status = 'text' and p_proposal_index < r.proposal_count
    and r.document_version_id = (
      select v.id from public.document_versions as v
      where v.company_id = p_company_id and v.document_id = p_document_id order by v.version_number desc limit 1
    );
  if not found then
    raise exception 'Term proposal unavailable' using errcode = 'P0002';
  end if;

  -- The worker seals the verified source span, original suggestion and reviewed value together.
  -- SQL checks envelope framing and never opens it.
  decided_at := clock_timestamp();
  begin
    insert into public.document_term_decisions (
      company_id, id, document_id, document_version_id, proposal_index, action, decision_envelope,
      created_by, created_at, updated_at
    ) values (
      p_company_id, p_decision_id, p_document_id, p_version_id, p_proposal_index, p_action, p_decision_envelope,
      p_actor_id, decided_at, decided_at
    );
    if not found then
      raise exception 'Term decision storage unavailable';
    end if;
  exception
    when check_violation or not_null_violation then
      raise exception 'Invalid term decision envelope' using errcode = '22023';
    when unique_violation then
      raise exception 'Term decision conflict' using errcode = '23505';
  end;

  insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
  values (p_company_id, 'vault.document.term_decided', document_scope, false,
    jsonb_build_object(
      'record_type', 'document_term_decision', 'record_id', p_decision_id,
      'source', jsonb_build_object('document_id', p_document_id, 'document_version_id', p_version_id),
      'before', jsonb_build_object('status', 'pending'),
      'after', jsonb_build_object('action', p_action, 'proposal_index', p_proposal_index)
    ), decided_at, decided_at, p_actor_id);
  if not found then
    raise exception 'Term decision event unavailable';
  end if;

  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_at, updated_at, created_by)
  values (p_company_id, 'vault.document.term_decided', 'document', p_document_id,
    jsonb_build_object('document_version_id', p_version_id, 'decision_id', p_decision_id),
    decided_at, decided_at, p_actor_id);
  if not found then
    raise exception 'Term decision audit unavailable';
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'document_id', p_document_id, 'document_version_id', p_version_id,
    'decision_id', p_decision_id, 'proposal_index', p_proposal_index, 'action', p_action,
    'actor_id', p_actor_id, 'created_at', decided_at
  );
end;
$$;

revoke all on function public.record_document_term_decision(uuid, uuid, uuid, uuid, uuid, integer, text, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.record_document_term_decision(uuid, uuid, uuid, uuid, uuid, integer, text, jsonb)
to service_role;
