create function opencharter_private.valid_obligation_text(p_value text, p_limit integer)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case when char_length(p_value) between 1 and p_limit then
    p_value collate "C" ~ U&'[^\0020\00A0\1680\2000-\200A\202F\205F\3000\FEFF]'
    and p_value collate "C" !~ U&'[\0001-\001F\007F-\009F\2028\2029]'
  else false end;
$$;

create table public.obligations (
  id uuid not null default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  title text collate "C" not null check (opencharter_private.valid_obligation_text(title, 200)),
  kind text not null check (kind in ('deadline', 'recurring')),
  cadence text,
  due_on date not null check (due_on between date '0001-01-01' and date '9999-12-31'),
  -- Keep the user identifier when their membership changes or is removed.
  owner_id uuid not null,
  status text not null default 'open',
  source_type text not null default 'manual' check (source_type = 'manual'),
  rule_reference text collate "C" not null check (opencharter_private.valid_obligation_text(rule_reference, 200)),
  source_citation text collate "C" not null check (opencharter_private.valid_obligation_text(source_citation, 1000)),
  last_reviewed_on date not null check (last_reviewed_on between date '0001-01-01' and date '9999-12-31'),
  evidence_document_id uuid,
  evidence_document_version_id uuid,
  completed_at timestamptz,
  completed_by uuid,
  revision integer not null default 1 check (revision > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null check (updated_at >= created_at),
  created_by uuid not null,
  primary key (company_id, id),
  foreign key (company_id, evidence_document_version_id) references public.document_versions (company_id, id),
  check ((kind = 'deadline' and cadence is null)
    or (kind = 'recurring' and cadence is not null and cadence in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly'))),
  check ((status = 'open' and evidence_document_id is null and evidence_document_version_id is null
      and completed_at is null and completed_by is null)
    or (status = 'completed' and evidence_document_id is not null and evidence_document_version_id is not null
      and completed_at is not null and completed_at = updated_at and completed_by is not null))
);
create index obligations_company_status_due_idx on public.obligations (company_id, status, due_on, id);

alter table public.obligations enable row level security;
revoke all on public.obligations from public, anon, authenticated, service_role;
grant select on public.obligations to authenticated;

-- The exact evidence version is retained by the FK, and its document's access scope and
-- privilege are immutable. The same Compliance check authorizes the row, evidence and event.
create policy obligations_read on public.obligations for select to authenticated
  using (opencharter_private.has_scope(company_id, 'compliance'));
create policy obligations_create on public.obligations for insert to authenticated with check (false);
create policy obligations_change on public.obligations for update to authenticated using (false) with check (false);
create policy obligations_remove on public.obligations for delete to authenticated using (false);

create function opencharter_private.lock_obligation_actor(p_company_id uuid)
returns public.memberships
language plpgsql
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  membership public.memberships;
begin
  if actor is null or not opencharter_private.has_scope(p_company_id, 'compliance') then
    raise exception 'Compliance workspace access required' using errcode = '42501';
  end if;

  -- M0 access changes lock company first. The locked membership check also covers
  -- changes that committed while this operation was waiting for a lock.
  perform 1 from public.companies where company_id = p_company_id for key share;
  select * into membership from public.memberships
  where company_id = p_company_id and user_id = actor for share;
  if not found or not opencharter_private.vault_scope_visible(
    membership.role, membership.workspace_scopes, 'compliance', false
  ) then
    raise exception 'Compliance workspace access required' using errcode = '42501';
  end if;
  return membership;
end;
$$;

create function opencharter_private.require_obligation_owner(
  p_actor public.memberships, p_owner_id uuid, p_existing_owner_id uuid
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Reject arbitrary assignments before consulting the target membership, even if it exists.
  if p_owner_id is null or ((p_actor).role <> 'admin'
    and p_owner_id is distinct from (p_actor).user_id and p_owner_id is distinct from p_existing_owner_id) then
    raise exception 'Obligation owner unavailable' using errcode = '42501';
  end if;

  perform 1 from public.memberships
  where company_id = (p_actor).company_id and user_id = p_owner_id
    and opencharter_private.vault_scope_visible(role, workspace_scopes, 'compliance', false)
  for share;
  if not found then
    raise exception 'Obligation owner unavailable' using errcode = '42501';
  end if;
end;
$$;

create function opencharter_private.obligation_date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_value is null or char_length(p_value) <> 10 or p_value collate "C" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Invalid obligation date' using errcode = '22023';
  end if;
  return make_date(substr(p_value, 1, 4)::integer, substr(p_value, 6, 2)::integer, substr(p_value, 9, 2)::integer);
exception when datetime_field_overflow then
  raise exception 'Invalid obligation date' using errcode = '22023';
end;
$$;

create function opencharter_private.lock_open_obligation(p_company_id uuid, p_id uuid, p_expected_revision integer)
returns public.obligations
language plpgsql
set search_path = ''
as $$
declare
  entry public.obligations;
begin
  select * into entry from public.obligations where company_id = p_company_id and id = p_id for update;
  if not found or entry.revision is distinct from p_expected_revision or entry.status <> 'open' then
    raise exception 'Open obligation unavailable or changed' using errcode = 'P0002';
  end if;
  return entry;
end;
$$;

create function opencharter_private.check_obligation_evidence()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.status <> 'open' then
    raise exception 'New obligation must be open' using errcode = '22023';
  elsif tg_op = 'UPDATE' and old.status = 'completed' then
    raise exception 'Completed obligation is immutable' using errcode = '55000';
  end if;

  if new.status = 'completed' then
    -- The document and exact version must match. Scope and privilege are immutable on documents.
    perform 1 from public.documents as d join public.document_versions as v
      on v.company_id = d.company_id and v.document_id = d.id
    where d.company_id = new.company_id and d.id = new.evidence_document_id
      and v.id = new.evidence_document_version_id and d.workspace_scope = 'compliance' and not d.privileged;
    if not found then
      raise exception 'Compliance evidence version unavailable' using errcode = 'P0002';
    end if;
  end if;
  return new;
end;
$$;

create function opencharter_private.obligation_state(p_entry public.obligations)
returns jsonb
language sql
stable
set search_path = ''
set timezone = 'UTC'
as $$
  select jsonb_build_object(
    'title', (p_entry).title, 'kind', (p_entry).kind, 'cadence', (p_entry).cadence,
    'due_on', (p_entry).due_on, 'owner_id', (p_entry).owner_id, 'status', (p_entry).status,
    'source_type', (p_entry).source_type, 'rule_reference', (p_entry).rule_reference,
    'source_citation', (p_entry).source_citation, 'last_reviewed_on', (p_entry).last_reviewed_on,
    'evidence_document_id', (p_entry).evidence_document_id,
    'evidence_document_version_id', (p_entry).evidence_document_version_id,
    'completed_at', (p_entry).completed_at, 'completed_by', (p_entry).completed_by,
    'revision', (p_entry).revision
  );
$$;

create function opencharter_private.obligation_receipt(p_entry public.obligations)
returns jsonb
language sql
stable
set search_path = ''
set timezone = 'UTC'
as $$
  select opencharter_private.obligation_state(p_entry) || jsonb_build_object(
    'id', (p_entry).id, 'company_id', (p_entry).company_id, 'created_at', (p_entry).created_at,
    'updated_at', (p_entry).updated_at, 'created_by', (p_entry).created_by
  );
$$;

create function opencharter_private.append_obligation_event()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  event_kind text;
  previous_state jsonb;
  evidence jsonb;
begin
  if actor is null then
    raise exception 'Compliance workspace access required' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    event_kind := 'compliance.obligation.created';
  else
    previous_state := opencharter_private.obligation_state(old);
    event_kind := 'compliance.obligation.updated';
    if new.status = 'completed' then
      event_kind := 'compliance.obligation.completed';
      evidence := jsonb_build_object('document_id', new.evidence_document_id,
        'document_version_id', new.evidence_document_version_id);
    end if;
  end if;

  insert into public.events (company_id, kind, workspace_scope, privileged, payload, created_at, updated_at, created_by)
  values (new.company_id, event_kind, 'compliance', false,
    jsonb_build_object('record_type', 'obligation', 'record_id', new.id, 'source', evidence,
      'before', previous_state, 'after', opencharter_private.obligation_state(new)),
    new.updated_at, new.updated_at, actor);
  if not found then raise exception 'Obligation history unavailable'; end if;
  return null;
end;
$$;

create trigger obligations_check_evidence before insert or update on public.obligations
  for each row execute function opencharter_private.check_obligation_evidence();
create trigger obligations_record_event after insert or update on public.obligations
  for each row execute function opencharter_private.append_obligation_event();
create trigger obligations_keep_occurrences before delete or truncate on public.obligations
  for each statement execute function opencharter_private.reject_history_mutation();

create function public.save_obligation(
  p_company_id uuid, p_title text, p_kind text, p_due_on text, p_owner_id uuid,
  p_rule_reference text, p_source_citation text, p_last_reviewed_on text,
  p_cadence text default null, p_id uuid default null, p_expected_revision integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor public.memberships := opencharter_private.lock_obligation_actor(p_company_id);
  entry public.obligations;
  due_date date;
  reviewed_date date;
  edited_at timestamptz;
begin
  if p_id is not null then
    entry := opencharter_private.lock_open_obligation(p_company_id, p_id, p_expected_revision);
  elsif p_expected_revision is not null then
    raise exception 'Creation does not take a revision' using errcode = '22023';
  end if;
  perform opencharter_private.require_obligation_owner(actor, p_owner_id, entry.owner_id);

  if not opencharter_private.valid_obligation_text(p_title, 200)
    or not opencharter_private.valid_obligation_text(p_rule_reference, 200)
    or not opencharter_private.valid_obligation_text(p_source_citation, 1000) then
    raise exception 'Invalid obligation text' using errcode = '22023';
  end if;
  if ((p_kind = 'deadline' and p_cadence is null)
    or (p_kind = 'recurring' and p_cadence in ('daily', 'weekly', 'monthly', 'quarterly', 'yearly'))) is distinct from true then
    raise exception 'Invalid obligation schedule' using errcode = '22023';
  end if;
  due_date := opencharter_private.obligation_date(p_due_on);
  reviewed_date := opencharter_private.obligation_date(p_last_reviewed_on);

  if p_id is null then
    edited_at := clock_timestamp();
    insert into public.obligations (company_id, title, kind, cadence, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (p_company_id, p_title, p_kind, p_cadence, due_date, p_owner_id, p_rule_reference,
      p_source_citation, reviewed_date, edited_at, edited_at, actor.user_id)
    returning * into strict entry;
  elsif (entry.title collate "C", entry.kind, entry.cadence, entry.due_on, entry.owner_id,
    entry.rule_reference collate "C", entry.source_citation collate "C", entry.last_reviewed_on)
    is distinct from (p_title, p_kind, p_cadence, due_date, p_owner_id, p_rule_reference, p_source_citation, reviewed_date) then
    update public.obligations set title = p_title, kind = p_kind, cadence = p_cadence, due_on = due_date,
      owner_id = p_owner_id, rule_reference = p_rule_reference, source_citation = p_source_citation,
      last_reviewed_on = reviewed_date, revision = revision + 1,
      updated_at = greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond')
    where company_id = p_company_id and id = p_id returning * into strict entry;
  end if;
  return opencharter_private.obligation_receipt(entry);
end;
$$;

create function public.close_obligation(
  p_company_id uuid, p_id uuid, p_expected_revision integer,
  p_evidence_document_id uuid, p_evidence_document_version_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor public.memberships := opencharter_private.lock_obligation_actor(p_company_id);
  entry public.obligations := opencharter_private.lock_open_obligation(p_company_id, p_id, p_expected_revision);
  closed_at timestamptz := greatest(clock_timestamp(), entry.updated_at + interval '1 microsecond');
begin
  update public.obligations set status = 'completed', evidence_document_id = p_evidence_document_id,
    evidence_document_version_id = p_evidence_document_version_id, completed_by = actor.user_id,
    completed_at = closed_at, updated_at = closed_at, revision = revision + 1
  where company_id = p_company_id and id = p_id returning * into strict entry;
  return opencharter_private.obligation_receipt(entry);
end;
$$;

revoke all on function
  opencharter_private.valid_obligation_text(text, integer), opencharter_private.lock_obligation_actor(uuid),
  opencharter_private.require_obligation_owner(public.memberships, uuid, uuid), opencharter_private.obligation_date(text),
  opencharter_private.lock_open_obligation(uuid, uuid, integer), opencharter_private.check_obligation_evidence(),
  opencharter_private.obligation_state(public.obligations), opencharter_private.obligation_receipt(public.obligations),
  opencharter_private.append_obligation_event(),
  public.save_obligation(uuid, text, text, text, uuid, text, text, text, text, uuid, integer),
  public.close_obligation(uuid, uuid, integer, uuid, uuid)
from public, anon, authenticated, service_role;
grant execute on function
  public.save_obligation(uuid, text, text, text, uuid, text, text, text, text, uuid, integer),
  public.close_obligation(uuid, uuid, integer, uuid, uuid)
to authenticated;
