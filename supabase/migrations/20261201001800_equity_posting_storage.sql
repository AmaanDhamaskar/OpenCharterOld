create table public.equity_postings (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  ledger_revision bigint not null check (ledger_revision > 0),
  previous_revision bigint generated always as (
    case when ledger_revision > 1 then ledger_revision - 1 end
  ) stored,
  request_id uuid not null,
  approval_id uuid not null,
  proposed_by uuid not null,
  approved_by uuid not null,
  proposed_at timestamptz not null,
  approved_at timestamptz not null,
  posted_at timestamptz not null default clock_timestamp(),
  intent text not null check (intent in ('post_native', 'import_ocf')),
  source text generated always as (
    case intent when 'post_native' then 'native' when 'import_ocf' then 'external' end
  ) stored not null,
  batch_size integer not null check (batch_size > 0),
  batch_sha256 bytea not null check (octet_length(batch_sha256) = 32),
  primary key (company_id, id),
  unique (company_id, ledger_revision),
  unique (company_id, request_id),
  unique (company_id, approval_id),
  unique (company_id, id, ledger_revision, source, batch_size),
  foreign key (company_id, previous_revision) references public.equity_postings (company_id, ledger_revision),
  check (
    isfinite(proposed_at) and isfinite(approved_at) and isfinite(posted_at)
    and proposed_at <= approved_at and approved_at <= posted_at
  )
);

-- The official object schema does not bound the identifier's length. Index a
-- fixed-width digest so long IDs fit while their full text remains in storage.
create function opencharter_private.equity_ocf_id_sha256(p_ocf_id text)
returns bytea
language sql
immutable
strict
set search_path = ''
as $$
  select sha256(convert_to(p_ocf_id, 'UTF8'));
$$;

create table public.ocf_objects (
  company_id uuid not null,
  id uuid not null default gen_random_uuid(),
  posting_id uuid not null,
  ledger_revision bigint not null,
  source text not null,
  batch_size integer not null,
  position integer not null check (position between 1 and batch_size),
  object_type text collate "C" not null check (btrim(object_type) <> ''),
  ocf_id text collate "C" not null,
  payload jsonb not null,
  primary key (company_id, id),
  unique (company_id, ledger_revision, position),
  foreign key (company_id, posting_id, ledger_revision, source, batch_size)
    references public.equity_postings (company_id, id, ledger_revision, source, batch_size),
  check (
    jsonb_typeof(payload) = 'object'
    and (payload -> 'object_type') is not distinct from to_jsonb(object_type)
    and (payload -> 'id') is not distinct from to_jsonb(ocf_id)
  )
);

create unique index ocf_objects_company_ocf_id_key
  on public.ocf_objects (company_id, opencharter_private.equity_ocf_id_sha256(ocf_id));

alter table public.equity_postings enable row level security;
alter table public.ocf_objects enable row level security;

revoke all on public.equity_postings, public.ocf_objects from public, anon, authenticated, service_role;
grant select (company_id, id, ledger_revision, source, position, object_type, ocf_id, payload)
  on public.ocf_objects to authenticated;

create policy equity_postings_read on public.equity_postings for select to authenticated using (false);
create policy equity_postings_create on public.equity_postings for insert to authenticated with check (false);
create policy equity_postings_change on public.equity_postings for update to authenticated using (false) with check (false);
create policy equity_postings_remove on public.equity_postings for delete to authenticated using (false);

create policy ocf_objects_read on public.ocf_objects
  for select to authenticated using (opencharter_private.has_scope(company_id, 'equity'));
create policy ocf_objects_create on public.ocf_objects for insert to authenticated with check (false);
create policy ocf_objects_change on public.ocf_objects for update to authenticated using (false) with check (false);
create policy ocf_objects_remove on public.ocf_objects for delete to authenticated using (false);

-- Record the verified actors as historical user IDs. A later revocation must not
-- mutate the posting or be blocked by a foreign key to the current membership row.
create function opencharter_private.check_equity_posting_actors()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.memberships as m
  where m.company_id = new.company_id and m.user_id = new.proposed_by
    and (m.role = 'admin' or (m.role = 'member' and 'equity' = any (m.workspace_scopes)))
  for share;
  if not found then
    raise exception 'Equity posting proposer unavailable' using errcode = '23514';
  end if;

  perform 1 from public.memberships as m
  where m.company_id = new.company_id and m.user_id = new.approved_by and m.role = 'admin'
  for share;
  if not found then
    raise exception 'Equity posting approver unavailable' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- The approval boundary can bind the same versioned representation before any ledger write.
create function opencharter_private.equity_batch_sha256(
  p_company_id uuid, p_intent text, p_expected_revision bigint, p_objects jsonb
)
returns bytea
language sql
immutable
strict
set search_path = ''
as $$
  select sha256(convert_to(
    jsonb_build_array('opencharter.equity.batch.v1', p_company_id, p_intent, p_expected_revision, p_objects)::text,
    'UTF8'
  ));
$$;

create function opencharter_private.check_equity_posting_batch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  object_count bigint;
  objects jsonb;
begin
  select count(*), jsonb_agg(o.payload order by o.position)
  into object_count, objects
  from public.ocf_objects as o
  where o.company_id = new.company_id and o.ledger_revision = new.ledger_revision;

  if object_count <> new.batch_size or new.batch_sha256 is distinct from
    opencharter_private.equity_batch_sha256(new.company_id, new.intent, new.ledger_revision - 1, objects)
  then
    raise exception 'Equity posting batch does not match review' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function opencharter_private.check_equity_posting_actors(),
  opencharter_private.equity_ocf_id_sha256(text),
  opencharter_private.equity_batch_sha256(uuid, text, bigint, jsonb),
  opencharter_private.check_equity_posting_batch()
from public, anon, authenticated, service_role;

create trigger equity_postings_check_actors before insert on public.equity_postings
  for each row execute function opencharter_private.check_equity_posting_actors();

-- Every position must be occupied at commit. The foreign key and position bounds
-- prevent later inserts from extending that completed batch.
create constraint trigger equity_postings_complete
  after insert on public.equity_postings deferrable initially deferred
  for each row execute function opencharter_private.check_equity_posting_batch();

create trigger equity_postings_append_only before update or delete or truncate on public.equity_postings
  for each statement execute function opencharter_private.reject_history_mutation();
create trigger ocf_objects_append_only before update or delete or truncate on public.ocf_objects
  for each statement execute function opencharter_private.reject_history_mutation();
