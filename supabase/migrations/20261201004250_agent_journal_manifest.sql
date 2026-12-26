-- Restore trusted descriptors from the immutable T08 journal without opening payloads.
create function public.read_agent_run_manifest(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_workspace_scope text, p_task text, p_run_id uuid, p_verified_claims jsonb,
  p_after_sequence integer, p_through_sequence integer, p_limit integer
)
returns table (
  company_id uuid, run_id uuid, run_status text, committed_last_sequence integer,
  through_sequence integer, next_after_sequence integer, entries jsonb
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  page_last_sequence integer;
  expected_count integer;
begin
  if p_after_sequence is null or p_after_sequence < 0
    or p_limit is null or p_limit not between 1 and 100
    or (p_through_sequence is null and p_after_sequence <> 0)
    or p_through_sequence < p_after_sequence then
    raise exception 'Invalid agent journal manifest cursor' using errcode = '22023';
  end if;

  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_run_id, p_verified_claims, false
  );

  -- Keep the run status, indexed head lookup and bounded page in one SQL snapshot.
  with head as (
    select r.status, coalesce((
      select e.sequence from opencharter_private.agent_run_events as e
      where e.company_id = r.company_id and e.run_id = r.id
      order by e.sequence desc
      limit 1
    ), 0) as last_sequence
    from opencharter_private.agent_runs as r
    where r.company_id = p_company_id and r.id = p_run_id
  )
  select h.status, h.last_sequence, coalesce(p_through_sequence, h.last_sequence),
    max(page.sequence), coalesce(jsonb_agg(
      jsonb_build_object('sequence', page.sequence, 'payload_id', page.payload_id, 'purpose', page.purpose)
      order by page.sequence
    ) filter (where page.sequence is not null), '[]'::jsonb)
  into strict run_status, committed_last_sequence, through_sequence, page_last_sequence, entries
  from head as h
  left join lateral (
    select e.sequence, e.payload_id, e.purpose
    from opencharter_private.agent_run_events as e
    where e.company_id = p_company_id and e.run_id = p_run_id
      and e.sequence > p_after_sequence and e.sequence <= coalesce(p_through_sequence, h.last_sequence)
    order by e.sequence
    limit p_limit
  ) as page on true
  group by h.status, h.last_sequence;

  if through_sequence > committed_last_sequence then
    raise exception 'Invalid agent journal manifest cursor' using errcode = '22023';
  end if;
  expected_count := least(p_limit, through_sequence - p_after_sequence);
  if jsonb_array_length(entries) <> expected_count
    or (expected_count > 0 and page_last_sequence <> p_after_sequence + expected_count) then
    raise exception 'Agent journal manifest has a sequence gap' using errcode = '55000';
  end if;

  -- Membership, account and session rows stay locked, but session time can elapse.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, p_workspace_scope, p_task,
    p_verified_claims, false
  );
  company_id := p_company_id;
  run_id := p_run_id;
  if page_last_sequence < through_sequence then
    next_after_sequence := page_last_sequence;
  end if;
  return next;
end;
$$;

revoke all on function
  public.read_agent_run_manifest(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, integer, integer)
from public, anon, authenticated, service_role;

grant execute on function
  public.read_agent_run_manifest(uuid, uuid, uuid, timestamptz, text, text, uuid, jsonb, integer, integer, integer)
to service_role;
