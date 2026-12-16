-- A review receipt binds a session and exact grant to one immutable action.
create table opencharter_private.agent_action_reviews (
  company_id uuid not null,
  action_id uuid not null,
  id uuid not null default gen_random_uuid(),
  actor_id uuid not null,
  membership_id uuid not null,
  membership_updated_at timestamptz not null check (isfinite(membership_updated_at)),
  session_id uuid not null,
  reviewed_at timestamptz not null check (isfinite(reviewed_at)),
  primary key (company_id, action_id, id),
  foreign key (company_id, action_id) references opencharter_private.agent_actions (company_id, id),
  foreign key (company_id, membership_id)
    references opencharter_private.used_membership_ids (company_id, id)
);

create table opencharter_private.agent_action_decisions (
  company_id uuid not null,
  action_id uuid not null,
  id uuid not null default gen_random_uuid(),
  review_id uuid not null,
  decided_by uuid not null,
  decision text collate "C" not null check (decision in ('approve', 'reject', 'edit')),
  decided_at timestamptz not null check (isfinite(decided_at)),
  replacement_action_id uuid,
  primary key (company_id, action_id),
  unique (company_id, id),
  unique (company_id, replacement_action_id),
  foreign key (company_id, action_id, review_id)
    references opencharter_private.agent_action_reviews (company_id, action_id, id),
  foreign key (company_id, replacement_action_id)
    references opencharter_private.agent_actions (company_id, id),
  check ((decision = 'edit') = (replacement_action_id is not null)),
  check (replacement_action_id is distinct from action_id)
);

alter table opencharter_private.agent_action_reviews enable row level security;
alter table opencharter_private.agent_action_decisions enable row level security;

revoke all on opencharter_private.agent_action_reviews, opencharter_private.agent_action_decisions
  from public, anon, authenticated, service_role;

create policy agent_action_reviews_read on opencharter_private.agent_action_reviews
  for select using (false);
create policy agent_action_reviews_create on opencharter_private.agent_action_reviews
  for insert with check (false);
create policy agent_action_reviews_change on opencharter_private.agent_action_reviews
  for update using (false) with check (false);
create policy agent_action_reviews_remove on opencharter_private.agent_action_reviews
  for delete using (false);
create policy agent_action_decisions_read on opencharter_private.agent_action_decisions
  for select using (false);
create policy agent_action_decisions_create on opencharter_private.agent_action_decisions
  for insert with check (false);
create policy agent_action_decisions_change on opencharter_private.agent_action_decisions
  for update using (false) with check (false);
create policy agent_action_decisions_remove on opencharter_private.agent_action_decisions
  for delete using (false);

create trigger agent_action_reviews_keep_history
  before update or delete on opencharter_private.agent_action_reviews
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_action_decisions_keep_history
  before update or delete on opencharter_private.agent_action_decisions
  for each row execute function opencharter_private.reject_history_mutation();

create trigger agent_action_reviews_keep_history_on_truncate
  before truncate on opencharter_private.agent_action_reviews
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger agent_action_decisions_keep_history_on_truncate
  before truncate on opencharter_private.agent_action_decisions
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.require_agent_action_admin(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz
)
returns uuid
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  -- Reject nonadmins before entering the company lock queue.
  if current_setting('role', true) is distinct from 'authenticated'
    or auth.uid() is distinct from p_actor_id or not exists (
      select 1 from public.memberships as m
      where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
        and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    ) then
    raise exception 'Agent action administrator unavailable' using errcode = '42501';
  end if;

  perform opencharter_private.require_interactive_agent_grant(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, 'compliance',
    'compliance_close', p_lock_company => true
  );

  -- The shared grant check locks the exact membership. Recheck the role after any wait.
  if not exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
      and m.id = p_membership_id and m.updated_at = p_membership_updated_at
  ) then
    raise exception 'Agent action administrator unavailable' using errcode = '42501';
  end if;
  return (auth.jwt() ->> 'session_id')::uuid;
end;
$$;

create function opencharter_private.require_agent_action_evidence(
  p_company_id uuid, p_document_id uuid, p_version_id uuid
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  perform 1 from public.documents as d
  join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
  where d.company_id = p_company_id and d.id = p_document_id and v.id = p_version_id
    and d.workspace_scope = 'compliance' and not d.privileged
  for key share of d, v;
  if not found then
    raise exception 'Compliance evidence version unavailable' using errcode = 'P0002';
  end if;
end;
$$;

create function opencharter_private.lock_pending_agent_action(p_company_id uuid, p_action_id uuid)
returns opencharter_private.agent_actions
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  proposal opencharter_private.agent_actions;
  obligation public.obligations;
begin
  -- Proposal identity is immutable. Read its keys before locking in T13 order:
  -- run, obligation, evidence, then action. A replacement also references the same run.
  select a.* into proposal from opencharter_private.agent_actions as a
  where a.company_id = p_company_id and a.id = p_action_id;
  if not found then
    raise exception 'Agent action unavailable' using errcode = 'P0002';
  end if;

  perform 1 from opencharter_private.agent_runs as r
  where r.company_id = p_company_id and r.id = proposal.run_id for key share;
  obligation := opencharter_private.lock_open_obligation(
    p_company_id, proposal.obligation_id, proposal.obligation_revision
  );
  if obligation.source_type <> 'manual' then
    raise exception 'Open manual obligation unavailable' using errcode = 'P0002';
  end if;

  perform opencharter_private.require_agent_action_evidence(
    p_company_id, proposal.evidence_document_id, proposal.evidence_document_version_id
  );
  perform 1 from opencharter_private.agent_actions as a
  where a.company_id = p_company_id and a.id = p_action_id for no key update;
  if exists (
    select 1 from opencharter_private.agent_action_decisions as d
    where d.company_id = p_company_id and d.action_id = p_action_id
  ) then
    raise exception 'Agent action already decided' using errcode = '23505';
  end if;
  return proposal;
end;
$$;

-- Evaluate the time boundaries after all resource locks, against the same
-- instant written to the review or decision. The admin check holds the session lock.
create function opencharter_private.agent_action_recorded_at(
  p_action opencharter_private.agent_actions, p_actor_id uuid, p_session_id uuid
)
returns timestamptz
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  recorded_at timestamptz := clock_timestamp();
begin
  if recorded_at < p_action.proposed_at or recorded_at >= p_action.expires_at
    or not exists (
      select 1 from auth.sessions as s
      where s.id = p_session_id and s.user_id = p_actor_id
        and (s.not_after is null or s.not_after > recorded_at)
    ) then
    raise exception 'Agent action or session is outside its validity window' using errcode = '42501';
  end if;
  return recorded_at;
end;
$$;

create function public.review_agent_action(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_action_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  reviewer_session uuid := opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  proposal opencharter_private.agent_actions := opencharter_private.lock_pending_agent_action(
    p_company_id, p_action_id
  );
  reviewed_at timestamptz := opencharter_private.agent_action_recorded_at(
    proposal, p_actor_id, reviewer_session
  );
  review_id uuid;
begin
  insert into opencharter_private.agent_action_reviews (
    company_id, action_id, actor_id, membership_id, membership_updated_at, session_id, reviewed_at
  ) values (
    p_company_id, p_action_id, p_actor_id, p_membership_id, p_membership_updated_at, reviewer_session, reviewed_at
  ) returning id into strict review_id;

  return (to_jsonb(proposal) - array['id', 'request_id']) || jsonb_build_object(
    'action_id', p_action_id, 'review_id', review_id, 'reviewed_at', reviewed_at,
    'reviewer_id', p_actor_id, 'reviewer_membership_id', p_membership_id,
    'reviewer_membership_updated_at', p_membership_updated_at
  );
end;
$$;

create function public.decide_agent_action(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_action_id uuid, p_review_id uuid, p_decision text,
  p_evidence_document_id uuid default null, p_evidence_document_version_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  reviewer_session uuid := opencharter_private.require_agent_action_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  prior_review opencharter_private.agent_action_reviews;
  proposal opencharter_private.agent_actions;
  decided_at timestamptz;
  decision_id uuid;
  replacement_id uuid;
begin
  if p_decision is null or p_decision collate "C" not in ('approve', 'reject', 'edit')
    or (p_decision = 'edit' and (p_evidence_document_id is null or p_evidence_document_version_id is null))
    or (p_decision <> 'edit' and (p_evidence_document_id is not null or p_evidence_document_version_id is not null)) then
    raise exception 'Invalid agent action decision' using errcode = '22023';
  end if;

  select r.* into prior_review from opencharter_private.agent_action_reviews as r
  where r.company_id = p_company_id and r.action_id = p_action_id and r.id = p_review_id
    and r.actor_id = p_actor_id and r.membership_id = p_membership_id
    and r.membership_updated_at = p_membership_updated_at and r.session_id = reviewer_session;
  if not found then
    raise exception 'Matching agent action review unavailable' using errcode = 'P0002';
  end if;

  proposal := opencharter_private.lock_pending_agent_action(p_company_id, p_action_id);
  if p_decision = 'edit' then
    if (p_evidence_document_id, p_evidence_document_version_id) =
      (proposal.evidence_document_id, proposal.evidence_document_version_id) then
      raise exception 'Agent action edit requires different evidence' using errcode = '22023';
    end if;
    perform opencharter_private.require_agent_action_evidence(
      p_company_id, p_evidence_document_id, p_evidence_document_version_id
    );
  end if;

  decided_at := opencharter_private.agent_action_recorded_at(proposal, p_actor_id, reviewer_session);
  if decided_at < prior_review.reviewed_at then
    raise exception 'Agent action review is from a later instant' using errcode = '42501';
  end if;

  if p_decision = 'edit' then
    -- Preserve the originating run and its grant. The edit decision records
    -- the new selector and links the independent pending action to this one.
    insert into opencharter_private.agent_actions (
      company_id, run_id, request_id, actor_id, membership_id, membership_updated_at, effect,
      obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
      proposed_at, expires_at
    ) values (
      p_company_id, proposal.run_id, gen_random_uuid(), proposal.actor_id, proposal.membership_id,
      proposal.membership_updated_at, proposal.effect, proposal.obligation_id, proposal.obligation_revision,
      p_evidence_document_id, p_evidence_document_version_id, decided_at, decided_at + interval '24 hours'
    ) returning id into strict replacement_id;
  end if;

  insert into opencharter_private.agent_action_decisions (
    company_id, action_id, review_id, decided_by, decision, decided_at, replacement_action_id
  ) values (
    p_company_id, p_action_id, p_review_id, p_actor_id, p_decision, decided_at, replacement_id
  ) returning id into strict decision_id;

  insert into public.audit_log (company_id, action, resource_type, resource_id, created_at, updated_at, created_by)
  values (p_company_id, 'agent.action.' || p_decision, 'agent_action', p_action_id,
    decided_at, decided_at, p_actor_id);
  if not found then
    raise exception 'Agent action audit unavailable';
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'action_id', p_action_id, 'review_id', p_review_id, 'decision_id', decision_id,
    'decided_by', p_actor_id, 'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at,
    'decision', p_decision, 'decided_at', decided_at, 'replacement_action_id', replacement_id
  );
end;
$$;

revoke all on function
  opencharter_private.require_agent_action_admin(uuid, uuid, uuid, timestamptz),
  opencharter_private.require_agent_action_evidence(uuid, uuid, uuid),
  opencharter_private.lock_pending_agent_action(uuid, uuid),
  opencharter_private.agent_action_recorded_at(opencharter_private.agent_actions, uuid, uuid),
  public.review_agent_action(uuid, uuid, uuid, timestamptz, uuid),
  public.decide_agent_action(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, uuid)
  from public, anon, authenticated, service_role;

grant execute on function
  public.review_agent_action(uuid, uuid, uuid, timestamptz, uuid),
  public.decide_agent_action(uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, uuid)
  to authenticated;
