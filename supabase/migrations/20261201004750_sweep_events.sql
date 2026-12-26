-- Source transactions publish to this outbox without locking enrollment or queue rows.
-- The deliberately FK-free key avoids acquiring a schedule or company lock from a trigger.
create type opencharter_private.sweep_target_kind as enum ('equity_posting', 'evidence_document', 'obligation');
create type opencharter_private.sweep_target as (
  kind opencharter_private.sweep_target_kind,
  id uuid
);

create table opencharter_private.sweep_event_state (
  company_id uuid not null,
  schedule_id uuid not null,
  schedule_version bigint not null check (schedule_version > 0),
  pending_since timestamptz not null check (isfinite(pending_since)),
  retry_at timestamptz check (isfinite(retry_at)),
  targets opencharter_private.sweep_target[] not null,
  full_scope boolean not null,
  primary key (company_id, schedule_id),
  check ((full_scope and cardinality(targets) = 0) or (not full_scope and cardinality(targets) between 1 and 16))
);

create table opencharter_private.sweep_run_targets (
  company_id uuid not null,
  run_id uuid not null,
  targets opencharter_private.sweep_target[] not null check (cardinality(targets) <= 16),
  primary key (company_id, run_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id)
);

alter table opencharter_private.sweep_event_state enable row level security;
alter table opencharter_private.sweep_run_targets enable row level security;
revoke all on opencharter_private.sweep_event_state, opencharter_private.sweep_run_targets
from public, anon, authenticated, service_role;
create policy sweep_event_state_read on opencharter_private.sweep_event_state for select using (false);
create policy sweep_event_state_create on opencharter_private.sweep_event_state for insert with check (false);
create policy sweep_event_state_change on opencharter_private.sweep_event_state
  for update using (false) with check (false);
create policy sweep_event_state_remove on opencharter_private.sweep_event_state for delete using (false);
create policy sweep_run_targets_read on opencharter_private.sweep_run_targets for select using (false);
create policy sweep_run_targets_create on opencharter_private.sweep_run_targets for insert with check (false);
create policy sweep_run_targets_change on opencharter_private.sweep_run_targets
  for update using (false) with check (false);
create policy sweep_run_targets_remove on opencharter_private.sweep_run_targets for delete using (false);

create function opencharter_private.merge_sweep_targets(
  p_left opencharter_private.sweep_target[], p_right opencharter_private.sweep_target[]
)
returns opencharter_private.sweep_target[]
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select array(select distinct row(t.kind, t.id)::opencharter_private.sweep_target
    from unnest(p_left || p_right) as t order by 1);
$$;

-- A source write only sees committed enrollment authority (or its own changes).
-- Dispatch rechecks under T71 locks. A late old-version write cannot replace newer work.
create function opencharter_private.record_sweep_event(
  p_company_id uuid, p_scope text, p_target opencharter_private.sweep_target
)
returns void
language sql
set search_path = pg_catalog, pg_temp
as $$
  insert into opencharter_private.sweep_event_state as e (
    company_id, schedule_id, schedule_version, pending_since, targets, full_scope
  )
  select s.company_id, s.id, s.version, clock_timestamp(),
    case when p_target is null then '{}'::opencharter_private.sweep_target[] else array[p_target] end,
    p_target is null
  from opencharter_private.sweep_schedules as s
  join public.memberships as m on m.company_id = s.company_id and m.user_id = s.actor_id
    and m.id = s.membership_id and m.updated_at = s.membership_updated_at and m.role = 'admin'
  join auth.users as u on u.id = s.actor_id
  where s.company_id = p_company_id and s.workspace_scope = p_scope and s.enabled
    and u.email_confirmed_at is not null and not u.is_anonymous and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= clock_timestamp())
  on conflict (company_id, schedule_id) do update
  set schedule_version = excluded.schedule_version,
    pending_since = case when e.schedule_version = excluded.schedule_version
      then e.pending_since else excluded.pending_since end,
    retry_at = case when e.schedule_version = excluded.schedule_version then e.retry_at end,
    targets = case
      when e.schedule_version < excluded.schedule_version then excluded.targets
      when e.full_scope or excluded.full_scope
        or cardinality(opencharter_private.merge_sweep_targets(e.targets, excluded.targets)) > 16
        then '{}'::opencharter_private.sweep_target[]
      else opencharter_private.merge_sweep_targets(e.targets, excluded.targets) end,
    full_scope = case when e.schedule_version < excluded.schedule_version then excluded.full_scope
      else e.full_scope or excluded.full_scope
        or cardinality(opencharter_private.merge_sweep_targets(e.targets, excluded.targets)) > 16 end
  where e.schedule_version <= excluded.schedule_version;
$$;

-- The current vault has no seal flag. Use the existing vault selection format allowlist.
create function opencharter_private.sweep_evidence_media(p_media_type text)
returns boolean
language sql immutable
set search_path = pg_catalog, pg_temp
as $$
  select p_media_type in (
    'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  );
$$;

create function opencharter_private.sweep_evidence_head_media(p_company_id uuid, p_document_id uuid)
returns text
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select v.media_type from public.document_versions as v
  where v.company_id = p_company_id and v.document_id = p_document_id
  order by v.version_number desc limit 1;
$$;

create function opencharter_private.queue_sweep_posting_or_obligation()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_relid = 'public.equity_postings'::regclass then
    perform opencharter_private.record_sweep_event(new.company_id, 'equity',
      row('equity_posting', new.id)::opencharter_private.sweep_target);
  else
    perform opencharter_private.record_sweep_event(new.company_id, 'compliance',
      row('obligation', new.id)::opencharter_private.sweep_target);
  end if;
  return null;
end;
$$;

create function opencharter_private.queue_sweep_evidence_version()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  scope text;
begin
  select d.workspace_scope into scope from public.documents as d
  where d.company_id = new.company_id and d.id = new.document_id and not d.privileged
    and d.workspace_scope in ('equity', 'compliance');
  if not found then return null; end if;

  -- Vault appends serialize the head. Ignore an out-of-order historic trusted insert.
  if not exists (
    select 1 from public.document_versions as v
    where v.company_id = new.company_id and v.document_id = new.document_id and v.version_number > new.version_number
  ) then
    if opencharter_private.sweep_evidence_media(new.media_type) then
      perform opencharter_private.record_sweep_event(new.company_id, scope,
        row('evidence_document', new.document_id)::opencharter_private.sweep_target);
    elsif exists (
      select 1 from public.document_versions as v
      where v.company_id = new.company_id and v.document_id = new.document_id
        and v.version_number = new.version_number - 1 and opencharter_private.sweep_evidence_media(v.media_type)
    ) then
      -- Refresh affected state through the scope scan without retaining the excluded source.
      perform opencharter_private.record_sweep_event(new.company_id, scope, null);
    end if;
  end if;
  return null;
end;
$$;

create function opencharter_private.queue_sweep_evidence_review()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1 from public.documents as d
    cross join lateral (
      select v.id, v.media_type from public.document_versions as v
      where v.company_id = d.company_id and v.document_id = d.id
      order by v.version_number desc limit 1
    ) as head
    where d.company_id = new.company_id and d.id = new.document_id
      and d.workspace_scope = 'equity' and not d.privileged
      and head.id = new.document_version_id and opencharter_private.sweep_evidence_media(head.media_type)
  ) then
    perform opencharter_private.record_sweep_event(new.company_id, 'equity',
      row('evidence_document', new.document_id)::opencharter_private.sweep_target);
  end if;
  return null;
end;
$$;

create trigger sweep_event_equity_posting after insert on public.equity_postings
for each row execute function opencharter_private.queue_sweep_posting_or_obligation();
create trigger sweep_event_obligation_create after insert on public.obligations
for each row execute function opencharter_private.queue_sweep_posting_or_obligation();
create trigger sweep_event_obligation_change after update on public.obligations for each row
when ((old.title, old.kind, old.cadence, old.due_on, old.owner_id, old.status, old.rule_reference,
  old.source_citation, old.last_reviewed_on, old.evidence_document_id, old.evidence_document_version_id)
  is distinct from (new.title, new.kind, new.cadence, new.due_on, new.owner_id, new.status, new.rule_reference,
  new.source_citation, new.last_reviewed_on, new.evidence_document_id, new.evidence_document_version_id))
execute function opencharter_private.queue_sweep_posting_or_obligation();
create trigger sweep_event_evidence_version after insert on public.document_versions
for each row execute function opencharter_private.queue_sweep_evidence_version();
create trigger sweep_event_evidence_review after insert on public.document_term_decisions
for each row when (new.action in ('confirm', 'correct'))
execute function opencharter_private.queue_sweep_evidence_review();

-- Source reads here use indexed scoped metadata only and never lock a business row.
create function opencharter_private.eligible_sweep_targets(
  p_company_id uuid, p_scope text, p_targets opencharter_private.sweep_target[]
)
returns opencharter_private.sweep_target[]
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select array(
    select row(t.kind, t.id)::opencharter_private.sweep_target from unnest(p_targets) as t
    where case t.kind
      when 'equity_posting' then p_scope = 'equity' and exists (
        select 1 from public.equity_postings as p where p.company_id = p_company_id and p.id = t.id
      )
      when 'obligation' then p_scope = 'compliance' and exists (
        select 1 from public.obligations as o where o.company_id = p_company_id and o.id = t.id
      )
      when 'evidence_document' then exists (
        select 1 from public.documents as d
        where d.company_id = p_company_id and d.id = t.id and d.workspace_scope = p_scope and not d.privileged
          and opencharter_private.sweep_evidence_media(
            opencharter_private.sweep_evidence_head_media(d.company_id, d.id)
          )
      )
    end
    order by t.kind, t.id
  );
$$;

-- Called only under the exact enrollment locks, with the corresponding outbox row locked.
-- A run without a target row is a scope scan. A new run gets its initial targets separately.
create function opencharter_private.coalesce_queued_sweep_targets(
  p_company_id uuid, p_run_id uuid, p_scope text, p_full_scope boolean,
  p_targets opencharter_private.sweep_target[]
)
returns void
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  merged opencharter_private.sweep_target[];
begin
  select opencharter_private.merge_sweep_targets(
    opencharter_private.eligible_sweep_targets(p_company_id, p_scope, t.targets), p_targets
  ) into merged
  from opencharter_private.sweep_run_targets as t
  where t.company_id = p_company_id and t.run_id = p_run_id;
  if not found then return; end if;

  if p_full_scope or cardinality(merged) > 16 then
    delete from opencharter_private.sweep_run_targets as t
    where t.company_id = p_company_id and t.run_id = p_run_id;
  else
    update opencharter_private.sweep_run_targets as t set targets = merged
    where t.company_id = p_company_id and t.run_id = p_run_id;
  end if;
end;
$$;

-- Fold in committed changes that land after the tick but before the first lease. The T83
-- claim already owns the enrollment, run and job locks. A busy producer will be picked up
-- by a later tick. Retries keep their original batch and any newer events stay pending.
create function opencharter_private.attach_sweep_events_on_first_claim()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  run opencharter_private.agent_runs;
  event opencharter_private.sweep_event_state;
begin
  select r.* into strict run from opencharter_private.agent_runs as r
  where r.company_id = new.company_id and r.id = new.run_id;
  select e.* into event from opencharter_private.sweep_event_state as e
  where e.company_id = run.company_id and e.schedule_id = run.sweep_schedule_id
    and e.schedule_version = run.sweep_schedule_version
  for update of e skip locked;
  if found then
    perform opencharter_private.coalesce_queued_sweep_targets(run.company_id, run.id, run.workspace_scope,
      event.full_scope, opencharter_private.eligible_sweep_targets(run.company_id, run.workspace_scope, event.targets));
    delete from opencharter_private.sweep_event_state as e
    where e.company_id = event.company_id and e.schedule_id = event.schedule_id;
  end if;
  return null;
end;
$$;

create trigger sweep_events_first_claim after update of status on opencharter_private.agent_jobs for each row
when (old.status = 'queued' and new.status = 'leased' and new.attempt = 1
  and new.kind in ('record_integrity_sweep', 'compliance_sweep'))
execute function opencharter_private.attach_sweep_events_on_first_claim();

-- Private integration point. The worker-facing caller must also validate the current
-- job lease and the source operation before using any reference.
create function opencharter_private.read_sweep_event_targets(p_company_id uuid, p_run_id uuid)
returns opencharter_private.sweep_target[]
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
declare
  targets opencharter_private.sweep_target[];
begin
  if not opencharter_private.lock_sweep_run_enrollment(p_company_id, p_run_id) then
    raise exception 'Sweep event authority unavailable' using errcode = '42501';
  end if;
  select opencharter_private.eligible_sweep_targets(r.company_id, r.workspace_scope, t.targets) into targets
  from opencharter_private.agent_runs as r
  join opencharter_private.sweep_run_targets as t on t.company_id = r.company_id and t.run_id = r.id
  where r.company_id = p_company_id and r.id = p_run_id;
  return targets;
end;
$$;

create index agent_runs_sweep_enrollment_idx
on opencharter_private.agent_runs (company_id, sweep_schedule_id, sweep_schedule_version)
where sweep_schedule_id is not null and status in ('queued', 'running');

-- The scheduler reads both producers' pending work. Active means the run and job
-- can still progress under the exact schedule version being considered.
create function opencharter_private.active_sweep_job(p_company_id uuid, p_schedule_id uuid, p_version bigint)
returns table (run_id uuid, attempt integer)
language sql stable
set search_path = pg_catalog, pg_temp
as $$
  select r.id, j.attempt
  from opencharter_private.agent_runs as r
  join opencharter_private.agent_jobs as j on j.company_id = r.company_id and j.run_id = r.id and j.kind = r.run_kind
  where r.company_id = p_company_id and r.sweep_schedule_id = p_schedule_id and r.sweep_schedule_version = p_version
    and r.status in ('queued', 'running') and j.status in ('queued', 'leased')
  order by j.attempt desc, j.id limit 1;
$$;

create or replace function opencharter_private.dispatch_due_sweeps()
returns integer
language plpgsql
set search_path = pg_catalog, pg_temp
set lock_timeout = '250ms'
as $$
declare
  tick_at constant timestamptz := clock_timestamp();
  candidate opencharter_private.sweep_schedules;
  event opencharter_private.sweep_event_state;
  targets opencharter_private.sweep_target[];
  cadence interval;
  next_attempt timestamptz;
  due boolean;
  event_due boolean;
  active_run uuid;
  active_attempt integer;
  new_run uuid;
  dispatched integer := 0;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Sweep dispatch requires read committed isolation' using errcode = '25000';
  end if;

  -- Poll without row locks. Skip stale grants and active attempts before applying the limit.
  for candidate in
    select s.*
    from opencharter_private.sweep_schedules as s
    join public.memberships as m
      on m.company_id = s.company_id and m.user_id = s.actor_id
      and m.id = s.membership_id and m.updated_at = s.membership_updated_at and m.role = 'admin'
    join auth.users as u on u.id = s.actor_id
    left join opencharter_private.sweep_tick_state as t
      on t.company_id = s.company_id and t.schedule_id = s.id and t.schedule_version = s.version
    left join opencharter_private.sweep_event_state as e
      on e.company_id = s.company_id and e.schedule_id = s.id and e.schedule_version = s.version
    left join lateral opencharter_private.active_sweep_job(s.company_id, s.id, s.version) as a on true
    where s.enabled and u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= tick_at)
      and coalesce(a.attempt, 0) = 0
      and least(
        coalesce(t.next_attempt_at, s.updated_at + make_interval(mins => s.cadence_minutes)),
        coalesce(e.retry_at, e.pending_since)
      ) <= tick_at
    order by least(
      coalesce(t.next_attempt_at, s.updated_at + make_interval(mins => s.cadence_minutes)),
      coalesce(e.retry_at, e.pending_since)
    ), s.company_id, s.id
    limit 32
  loop
    begin
      if not opencharter_private.lock_sweep_enrollment(
        candidate.company_id, candidate.id, candidate.version, candidate.actor_id,
        candidate.membership_id, candidate.membership_updated_at, candidate.workspace_scope, candidate.task
      ) then
        raise sqlstate 'OC031';
      end if;

      cadence := make_interval(mins => candidate.cadence_minutes);
      select t.next_attempt_at into next_attempt from opencharter_private.sweep_tick_state as t
      where t.company_id = candidate.company_id and t.schedule_id = candidate.id
        and t.schedule_version = candidate.version;
      due := coalesce(next_attempt, candidate.updated_at + cadence) <= tick_at;

      select a.run_id, a.attempt into active_run, active_attempt
      from opencharter_private.active_sweep_job(candidate.company_id, candidate.id, candidate.version) as a;
      if active_attempt > 0 then
        raise sqlstate 'OC031';
      end if;

      -- No business locks may be acquired after this. A busy outbox yields to its writer.
      select e.* into event from opencharter_private.sweep_event_state as e
      where e.company_id = candidate.company_id and e.schedule_id = candidate.id
        and e.schedule_version = candidate.version
      for update of e nowait;
      event_due := found and coalesce(event.retry_at, event.pending_since) <= tick_at;
      if not due and not event_due then
        raise sqlstate 'OC031';
      end if;

      targets := opencharter_private.eligible_sweep_targets(candidate.company_id, candidate.workspace_scope, event.targets);
      new_run := null;
      begin
        if active_run is not null then
          perform opencharter_private.coalesce_queued_sweep_targets(
            candidate.company_id, active_run, candidate.workspace_scope, due or coalesce(event.full_scope, false), targets
          );
        elsif due or coalesce(event.full_scope, false) or cardinality(targets) > 0 then
          select work.run_id into strict new_run
          from opencharter_private.create_sweep_run_and_job(candidate.company_id, candidate.id, candidate.version) as work;
          if not due and not event.full_scope then
            insert into opencharter_private.sweep_run_targets (company_id, run_id, targets)
            values (candidate.company_id, new_run, targets);
          end if;
        end if;

        if event.schedule_id is not null then
          delete from opencharter_private.sweep_event_state as e
          where e.company_id = event.company_id and e.schedule_id = event.schedule_id;
        end if;
        if due then
          next_attempt := date_bin(cadence, tick_at, candidate.updated_at) + cadence;
        end if;
      exception when lock_not_available or deadlock_detected then
        raise;
      when others then
        -- Roll back the partial enqueue and retain the same event batch for retry.
        new_run := null;
        next_attempt := tick_at + interval '5 minutes';
        if event.schedule_id is not null then
          update opencharter_private.sweep_event_state as e set retry_at = next_attempt
          where e.company_id = event.company_id and e.schedule_id = event.schedule_id;
        end if;
        raise warning 'Sweep enqueue failed (SQLSTATE %)', sqlstate;
      end;

      if due then
        insert into opencharter_private.sweep_tick_state (company_id, schedule_id, schedule_version, next_attempt_at)
        values (candidate.company_id, candidate.id, candidate.version, next_attempt)
        on conflict (company_id, schedule_id) do update
          set schedule_version = excluded.schedule_version, next_attempt_at = excluded.next_attempt_at;
      end if;
      if new_run is not null then dispatched := dispatched + 1; end if;
    exception when sqlstate 'OC031' or lock_not_available or deadlock_detected then
      null;
    end;
  end loop;
  return dispatched;
end;
$$;

revoke all on function
  opencharter_private.merge_sweep_targets(opencharter_private.sweep_target[], opencharter_private.sweep_target[]),
  opencharter_private.record_sweep_event(uuid, text, opencharter_private.sweep_target),
  opencharter_private.sweep_evidence_media(text),
  opencharter_private.sweep_evidence_head_media(uuid, uuid),
  opencharter_private.queue_sweep_posting_or_obligation(),
  opencharter_private.queue_sweep_evidence_version(),
  opencharter_private.queue_sweep_evidence_review(),
  opencharter_private.eligible_sweep_targets(uuid, text, opencharter_private.sweep_target[]),
  opencharter_private.coalesce_queued_sweep_targets(uuid, uuid, text, boolean, opencharter_private.sweep_target[]),
  opencharter_private.attach_sweep_events_on_first_claim(),
  opencharter_private.read_sweep_event_targets(uuid, uuid),
  opencharter_private.active_sweep_job(uuid, uuid, bigint)
from public, anon, authenticated, service_role;
