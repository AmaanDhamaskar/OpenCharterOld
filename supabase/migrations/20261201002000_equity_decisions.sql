-- A decision references the exact immutable proposal and its complete review digest.
alter table public.equity_proposals
  add constraint equity_proposals_review_key unique (company_id, id, review_sha256);

create table public.equity_decisions (
  company_id uuid not null,
  id uuid not null default gen_random_uuid(),
  request_id uuid not null,
  review_sha256 bytea not null check (octet_length(review_sha256) = 32),
  decided_by uuid not null,
  decider_membership_id uuid not null,
  decider_membership_updated_at timestamptz not null check (isfinite(decider_membership_updated_at)),
  decision text collate "C" not null check (decision in ('approve', 'reject')),
  decided_at timestamptz not null check (isfinite(decided_at)),
  primary key (company_id, id),
  unique (company_id, request_id),
  foreign key (company_id, request_id, review_sha256)
    references public.equity_proposals (company_id, id, review_sha256)
);

alter table public.equity_decisions enable row level security;
revoke all on public.equity_decisions from public, anon, authenticated, service_role;

create policy equity_decisions_read on public.equity_decisions
  for select to authenticated using (false);
create policy equity_decisions_create on public.equity_decisions
  for insert to authenticated with check (false);
create policy equity_decisions_change on public.equity_decisions
  for update to authenticated using (false) with check (false);
create policy equity_decisions_remove on public.equity_decisions
  for delete to authenticated using (false);

create trigger equity_decisions_append_only before update or delete or truncate on public.equity_decisions
  for each statement execute function opencharter_private.reject_history_mutation();

create function public.record_equity_decision(
  p_company_id uuid, p_request_id uuid, p_review_sha256 text, p_decision text,
  p_membership_id uuid, p_membership_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  decider_grant public.memberships;
  proposer_grant public.memberships;
  proposal record;
  decision_id uuid;
  decision_time timestamptz;
  status text;
  event_kind text;
begin
  if actor is null or auth.jwt() ->> 'is_anonymous' = 'true' then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  if p_company_id is null or p_request_id is null or p_membership_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at)
    or p_decision is null or p_decision collate "C" not in ('approve', 'reject')
    or p_review_sha256 is null or octet_length(p_review_sha256) <> 64
    or p_review_sha256 collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Equity decision' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity decision requires read committed isolation' using errcode = '25000';
  end if;

  -- Verify the exact admin grant without locking before entering the company lock queue.
  perform 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = actor and m.role = 'admin'
      and m.id = p_membership_id and m.updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  -- Use the same lock order as proposal creation and posting: company, grants, ledger.
  -- Commands after the company lock see fresh state at READ COMMITTED.
  perform 1 from public.companies where id = p_company_id for no key update;
  select m.* into decider_grant from public.memberships as m
    where m.company_id = p_company_id and m.user_id = actor for share;
  if not found or decider_grant.role <> 'admin'
    or decider_grant.id <> p_membership_id or decider_grant.updated_at <> p_membership_updated_at then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  select p.proposed_by, p.proposer_membership_id, p.proposer_membership_updated_at,
    p.intent, p.expected_revision, p.review_sha256
  into proposal from public.equity_proposals as p
  where p.company_id = p_company_id and p.id = p_request_id;
  if not found or proposal.review_sha256 <> decode(p_review_sha256, 'hex') then
    raise exception 'Equity review unavailable or changed' using errcode = 'P0002';
  end if;

  select m.* into proposer_grant from public.memberships as m
    where m.company_id = p_company_id and m.user_id = proposal.proposed_by for share;
  if not opencharter_private.equity_proposal_grant_matches(
    proposer_grant, proposal.proposer_membership_id, proposal.proposer_membership_updated_at
  ) then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.equity_decisions where company_id = p_company_id and request_id = p_request_id
  ) then
    raise exception 'Equity request already decided' using errcode = '23505';
  end if;
  if proposal.expected_revision <> coalesce((
    select max(ledger_revision) from public.equity_postings where company_id = p_company_id
  ), 0) then
    raise exception 'Equity ledger revision changed' using errcode = 'P0002';
  end if;

  decision_time := clock_timestamp();
  status := case p_decision when 'approve' then 'approved' else 'rejected' end;
  event_kind := 'equity.proposal.' || status;

  begin
    insert into public.equity_decisions (
      company_id, request_id, review_sha256, decided_by, decider_membership_id,
      decider_membership_updated_at, decision, decided_at
    ) values (
      p_company_id, p_request_id, proposal.review_sha256, actor, decider_grant.id,
      decider_grant.updated_at, p_decision, decision_time
    ) returning id into strict decision_id;

    insert into public.events (company_id, kind, workspace_scope, payload, created_at, updated_at, created_by)
    values (p_company_id, event_kind, 'equity',
      jsonb_build_object('record_type', 'equity_proposal', 'record_id', p_request_id,
        'after', jsonb_build_object('status', status)),
      decision_time, decision_time, actor);
    if not found then raise exception 'Equity decision event did not write a row'; end if;

    insert into public.audit_log (company_id, action, resource_type, resource_id, created_at, updated_at, created_by)
    values (p_company_id, event_kind, 'equity_proposal', p_request_id, decision_time, decision_time, actor);
    if not found then raise exception 'Equity decision audit did not write a row'; end if;
  exception
    when serialization_failure or deadlock_detected then
      raise exception 'Equity decision transaction retry required' using errcode = sqlstate;
    when others then
      raise exception 'Equity decision storage unavailable' using errcode = 'P0001';
  end;

  return jsonb_build_object(
    'company_id', p_company_id, 'request_id', p_request_id, 'decision_id', decision_id,
    'actor_id', actor, 'membership_id', decider_grant.id, 'membership_updated_at', decider_grant.updated_at,
    'decision', p_decision, 'decided_at', decision_time, 'intent', proposal.intent,
    'expected_revision', proposal.expected_revision::text, 'review_sha256', encode(proposal.review_sha256, 'hex')
  );
end;
$$;

revoke all on function public.record_equity_decision(uuid, uuid, text, text, uuid, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function public.record_equity_decision(uuid, uuid, text, text, uuid, timestamptz)
to authenticated;
