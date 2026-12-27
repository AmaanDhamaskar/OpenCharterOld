-- Meter credential operations against the same immutable assignment across replacements.
create table opencharter_private.signing_guest_limits (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  budget text collate "C" not null check (budget in ('issuance', 'failure')),
  event_ids uuid[] not null default '{}',
  event_times timestamptz[] not null default '{}',
  primary key (company_id, envelope_id, review_revision_id, assignment_id, budget),
  foreign key (company_id, envelope_id, review_revision_id, assignment_id)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id),
  constraint signing_guest_limits_event_bounds check (
    cardinality(event_ids) = cardinality(event_times)
    and cardinality(event_ids) <= case budget when 'issuance' then 3 else 10 end
    and case
      when cardinality(event_ids) = 0 then true
      when array_ndims(event_ids) = 1 and array_ndims(event_times) = 1
        and array_lower(event_ids, 1) = 1 and array_lower(event_times, 1) = 1 then
        array_position(event_ids, null) is null and array_position(event_times, null) is null
        and array_position(event_times, 'infinity'::timestamptz) is null
        and array_position(event_times, '-infinity'::timestamptz) is null
      else false
    end
  )
);

alter table opencharter_private.signing_guest_limits enable row level security;
revoke all on opencharter_private.signing_guest_limits from public, anon, authenticated, service_role;

create policy signing_guest_limits_read on opencharter_private.signing_guest_limits for select using (false);
create policy signing_guest_limits_create on opencharter_private.signing_guest_limits for insert with check (false);
create policy signing_guest_limits_change on opencharter_private.signing_guest_limits
  for update using (false) with check (false);
create policy signing_guest_limits_remove on opencharter_private.signing_guest_limits for delete using (false);

create trigger signing_guest_limits_keep_scope before update on opencharter_private.signing_guest_limits
  for each row when (
    (old.company_id, old.envelope_id, old.review_revision_id, old.assignment_id, old.budget)
      is distinct from (new.company_id, new.envelope_id, new.review_revision_id, new.assignment_id, new.budget)
  ) execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_limits_keep_history before delete on opencharter_private.signing_guest_limits
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_limits_keep_history_on_truncate before truncate on opencharter_private.signing_guest_limits
  for each statement execute function opencharter_private.reject_history_mutation();

create function opencharter_private.meter_signing_guest_limit(
  p_company_id uuid, p_envelope_id uuid, p_review_revision_id uuid, p_assignment_id uuid,
  p_operation text, p_event_id uuid default null
)
returns text
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  budget_name text;
  capacity integer;
  window_length interval;
  saved_ids uuid[];
  saved_times timestamptz[];
  active_ids uuid[];
  active_times timestamptz[];
  last_event timestamptz;
  checked_at timestamptz;
begin
  if num_nonnulls(p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id) <> 4
    or p_operation is null
    or p_operation collate "C" not in ('issue', 'check_verification', 'record_failure')
    or (p_operation collate "C" = 'check_verification') <> (p_event_id is null)
  then
    return 'invalid';
  end if;

  -- Take the exact assignment lock before any meter row, even on the first call.
  perform 1 from opencharter_private.signing_envelope_recipients r
    where (r.company_id, r.envelope_id, r.review_revision_id, r.assignment_id) =
      (p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id)
    for no key update;
  if not found then
    return 'invalid';
  end if;

  if p_operation collate "C" = 'issue' then
    budget_name := 'issuance';
    capacity := 3;
    window_length := interval '15 minutes';
  else
    budget_name := 'failure';
    capacity := 10;
    window_length := interval '30 minutes';
  end if;

  insert into opencharter_private.signing_guest_limits
    (company_id, envelope_id, review_revision_id, assignment_id, budget)
  values (p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id, budget_name)
  on conflict (company_id, envelope_id, review_revision_id, assignment_id, budget) do nothing;

  select m.event_ids, m.event_times into strict saved_ids, saved_times
  from opencharter_private.signing_guest_limits m
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id, budget_name)
  for no key update;
  checked_at := clock_timestamp();

  select coalesce(array_agg(e.event_id order by e.event_order), '{}'::uuid[]),
    coalesce(array_agg(e.event_time order by e.event_order), '{}'::timestamptz[]),
    max(e.event_time)
  into active_ids, active_times, last_event
  from unnest(saved_ids, saved_times) with ordinality as e(event_id, event_time, event_order)
  where e.event_time > checked_at - window_length;

  if p_event_id = any(active_ids) then
    return 'duplicate';
  end if;

  if cardinality(active_ids) >= capacity or (
    budget_name = 'issuance' and checked_at < last_event + interval '1 minute'
  ) then
    return 'limited';
  end if;

  if p_operation collate "C" = 'check_verification' then
    return 'allowed';
  end if;

  update opencharter_private.signing_guest_limits m
  set event_ids = array_append(active_ids, p_event_id),
    event_times = array_append(active_times, checked_at)
  where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget) =
    (p_company_id, p_envelope_id, p_review_revision_id, p_assignment_id, budget_name);
  return 'allowed';
end;
$$;

revoke all on function opencharter_private.meter_signing_guest_limit(uuid, uuid, uuid, uuid, text, uuid)
  from public, anon, authenticated, service_role;
