-- Retire the signature without a reason. Cached callers also fail closed.
create or replace function public.dismiss_workspace_finding(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_finding_id uuid, p_version integer
)
returns jsonb
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  raise exception 'Dismissal reason required' using errcode = '22023';
end;
$$;

create function public.dismiss_workspace_finding(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_finding_id uuid, p_version integer, p_reason text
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
  recorded_reason text;
begin
  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, true);
  if p_finding_id is null or p_version is null or p_version < 1 then
    raise exception 'Exact finding version required' using errcode = '22023';
  end if;
  if p_reason is null or p_reason collate "C" not in ('reviewed', 'tracked') then
    raise exception 'Invalid dismissal reason' using errcode = '22023';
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
    head.dismissed_by := p_actor_id;
    update opencharter_private.agent_findings as f
    set dismissed_at = head.dismissed_at, dismissed_by = p_actor_id
    where f.company_id = p_company_id and f.id = p_finding_id;
    insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by, created_at, updated_at)
    values (p_company_id, 'agent.finding.dismissed', 'agent_finding', p_finding_id,
      jsonb_build_object('workspace', p_workspace_scope, 'version', p_version, 'reason', p_reason),
      p_actor_id, head.dismissed_at, head.dismissed_at);
  end if;

  -- Read the choice from the immutable audit under the finding lock. A
  -- legacy dismissal has no recorded reason and cannot confirm a retry.
  select case when count(*) = 1 then min(a.details->>'reason') end into recorded_reason
  from public.audit_log as a
  where a.company_id = p_company_id and a.resource_id = p_finding_id
    and a.action = 'agent.finding.dismissed' and a.resource_type = 'agent_finding'
    and a.created_by = p_actor_id and a.created_at = head.dismissed_at
    and a.details @> jsonb_build_object('workspace', p_workspace_scope, 'version', p_version);
  if recorded_reason collate "C" is distinct from p_reason then
    raise exception 'Finding unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.require_finding_access(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, true);
  return jsonb_build_object('company_id', p_company_id, 'workspace_scope', p_workspace_scope,
    'finding_id', p_finding_id, 'version', p_version, 'dismissed_by', head.dismissed_by,
    'dismissed_at', head.dismissed_at, 'reason', recorded_reason);
end;
$$;

revoke all on function
  public.dismiss_workspace_finding(uuid, uuid, uuid, timestamptz, text, uuid, integer),
  public.dismiss_workspace_finding(uuid, uuid, uuid, timestamptz, text, uuid, integer, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.dismiss_workspace_finding(uuid, uuid, uuid, timestamptz, text, uuid, integer, text)
to authenticated;
