-- The batch digest binds company, intent, expected revision and ordered OCF.
-- The review digest adds the exact proposal, historical grant and review context.
create function opencharter_private.equity_review_sha256(
  p_request_id uuid, p_submission_id uuid, p_proposed_by uuid,
  p_membership_id uuid, p_membership_updated_at timestamptz, p_proposed_at timestamptz,
  p_batch_sha256 bytea, p_evidence jsonb, p_import_context jsonb
)
returns bytea
language sql
immutable
set search_path = ''
as $$
  select sha256(convert_to(jsonb_build_array(
    'opencharter.equity.review.v1', p_request_id, p_submission_id, p_proposed_by,
    p_membership_id, extract(epoch from p_membership_updated_at), extract(epoch from p_proposed_at),
    encode(p_batch_sha256, 'hex'), p_evidence, p_import_context
  )::text, 'UTF8'));
$$;

create table public.equity_proposals (
  company_id uuid not null references public.companies (id),
  id uuid not null,
  submission_id uuid not null,
  proposed_by uuid not null,
  proposer_membership_id uuid not null,
  proposer_membership_updated_at timestamptz not null check (isfinite(proposer_membership_updated_at)),
  proposed_at timestamptz not null check (isfinite(proposed_at)),
  intent text not null check (intent in ('post_native', 'import_ocf')),
  source text generated always as (
    case intent when 'post_native' then 'native' when 'import_ocf' then 'external' end
  ) stored not null,
  expected_revision bigint not null check (expected_revision between 0 and 9223372036854775806),
  objects jsonb not null check (jsonb_typeof(objects) = 'array' and octet_length(objects::text) <= 8388608),
  batch_size integer generated always as (jsonb_array_length(objects)) stored check (batch_size between 1 and 4096),
  evidence jsonb not null check (
    jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 8192
      and octet_length(evidence::text) <= 2097152
  ),
  import_context jsonb,
  batch_sha256 bytea not null check (
    batch_sha256 = opencharter_private.equity_batch_sha256(company_id, intent, expected_revision, objects)
  ),
  review_sha256 bytea not null check (
    review_sha256 = opencharter_private.equity_review_sha256(
      id, submission_id, proposed_by, proposer_membership_id, proposer_membership_updated_at, proposed_at,
      batch_sha256, evidence, import_context
    )
  ),
  primary key (company_id, id),
  unique (company_id, submission_id),
  check (
    (intent = 'post_native' and import_context is null)
    or (intent = 'import_ocf' and import_context is not null and jsonb_typeof(import_context) = 'object'
      and octet_length(import_context::text) <= 65536)
  )
);

alter table public.equity_proposals enable row level security;
revoke all on public.equity_proposals from public, anon, authenticated, service_role;

create policy equity_proposals_read on public.equity_proposals
  for select to authenticated using (false);
create policy equity_proposals_create on public.equity_proposals
  for insert to authenticated with check (false);
create policy equity_proposals_change on public.equity_proposals
  for update to authenticated using (false) with check (false);
create policy equity_proposals_remove on public.equity_proposals
  for delete to authenticated using (false);

create trigger equity_proposals_append_only before update or delete or truncate on public.equity_proposals
  for each statement execute function opencharter_private.reject_history_mutation();

-- This predicate only verifies the supplied grant. The worker independently verifies
-- the user's session and derives the company, actor and grant before calling the RPC.
create function opencharter_private.equity_proposal_grant_matches(
  p_grant public.memberships, p_membership_id uuid, p_membership_updated_at timestamptz
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_grant.id = p_membership_id and p_grant.updated_at = p_membership_updated_at
    and (p_grant.role = 'admin' or (p_grant.role = 'member' and 'equity' = any (p_grant.workspace_scopes))),
    false
  );
$$;

-- This is framing and reference validation for data already validated by the worker.
create function opencharter_private.check_equity_proposal_input(
  p_company_id uuid, p_intent text, p_objects jsonb, p_evidence jsonb, p_import_context jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  link jsonb;
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(p_objects) is distinct from 'array' or jsonb_typeof(p_evidence) is distinct from 'array'
    or octet_length(p_objects::text) > 8388608 or octet_length(p_evidence::text) > 2097152
    or octet_length(p_import_context::text) > 65536 then
    raise exception 'Invalid Equity proposal payload' using errcode = '22023';
  end if;
  if jsonb_array_length(p_objects) not between 1 and 4096 or jsonb_array_length(p_evidence) > 8192
    or exists (
      select 1 from jsonb_array_elements(p_objects) as o(payload)
      where jsonb_typeof(o.payload) <> 'object' or jsonb_typeof(o.payload -> 'id') is distinct from 'string'
        or jsonb_typeof(o.payload -> 'object_type') is distinct from 'string' or btrim(o.payload ->> 'object_type') = ''
    ) then
    raise exception 'Invalid Equity proposal objects' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_objects) as o(payload)
    group by opencharter_private.equity_ocf_id_sha256(o.payload ->> 'id') having count(*) > 1
  ) then
    raise exception 'Duplicate Equity proposal object' using errcode = '22023';
  end if;

  if p_intent = 'post_native' then
    if p_import_context is not null then
      raise exception 'Invalid Equity import context' using errcode = '22023';
    end if;
  else
    if jsonb_typeof(p_import_context) is distinct from 'object' then
      raise exception 'Invalid Equity import context' using errcode = '22023';
    end if;
    if p_import_context - array['ocf_version', 'issuer_id', 'package_sha256', 'as_of', 'generated_at', 'comments']
      <> '{}'::jsonb
      or (p_import_context -> 'ocf_version') is distinct from '"1.2.1"'::jsonb
      or jsonb_typeof(p_import_context -> 'issuer_id') is distinct from 'string'
      or jsonb_typeof(p_import_context -> 'package_sha256') is distinct from 'string'
      or (p_import_context ->> 'package_sha256') collate "C" !~ '^[0-9a-f]{64}$'
      or not coalesce((p_import_context ->> 'as_of') collate "C" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
      or not coalesce((p_import_context ->> 'generated_at') collate "C" ~
        '^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})$', false)
      or (case when p_import_context ? 'comments' then
        case when jsonb_typeof(p_import_context -> 'comments') = 'array' then exists (
          select 1 from jsonb_array_elements(p_import_context -> 'comments') as c(comment)
          where jsonb_typeof(c.comment) <> 'string'
        ) else true end
        else false end)
      or (select count(*) from jsonb_array_elements(p_objects) as o(payload)
        where o.payload -> 'object_type' = '"ISSUER"'::jsonb) <> 1
      or not exists (
        select 1 from jsonb_array_elements(p_objects) as o(payload)
        where o.payload -> 'object_type' = '"ISSUER"'::jsonb and o.payload -> 'id' = p_import_context -> 'issuer_id'
      ) then
      raise exception 'Invalid Equity import context' using errcode = '22023';
    end if;
  end if;

  for link in select value from jsonb_array_elements(p_evidence) loop
    if jsonb_typeof(link) <> 'object' then
      raise exception 'Invalid Equity proposal evidence' using errcode = '22023';
    end if;
    if link - array['transaction_id', 'kind', 'document_id', 'document_version_id'] <> '{}'::jsonb
      or jsonb_typeof(link -> 'transaction_id') is distinct from 'string'
      or not coalesce(link -> 'kind' in ('"instrument"'::jsonb, '"consent"'::jsonb), false)
      or not coalesce((link ->> 'document_id') collate "C" ~ uuid_pattern, false)
      or not coalesce((link ->> 'document_version_id') collate "C" ~ uuid_pattern, false) then
      raise exception 'Invalid Equity proposal evidence' using errcode = '22023';
    end if;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(p_evidence) as e(link)
    group by e.link -> 'transaction_id', e.link -> 'kind' having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_evidence) as e(transaction_id text, document_id uuid, document_version_id uuid)
    where not exists (
      select 1 from jsonb_array_elements(p_objects) as o(payload)
      where starts_with(o.payload ->> 'object_type', 'TX_')
        and (o.payload ->> 'id') collate "C" = e.transaction_id
    ) or not exists (
      select 1 from public.document_versions as v
      join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
      where v.company_id = p_company_id and v.document_id = e.document_id and v.id = e.document_version_id
        and d.workspace_scope = 'equity' and not d.privileged
    )
  ) then
    raise exception 'Invalid Equity proposal evidence' using errcode = '22023';
  end if;
end;
$$;

create function public.record_equity_proposal(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_submission_id uuid, p_intent text, p_expected_revision bigint, p_objects jsonb,
  p_evidence jsonb, p_import_context jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  grant_row public.memberships;
  proposal public.equity_proposals;
  batch_digest bytea;
  review_digest bytea;
begin
  if p_company_id is null or p_actor_id is null or p_membership_id is null or p_submission_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at)
    or p_intent is null or p_intent not in ('post_native', 'import_ocf')
    or p_expected_revision is null or p_expected_revision not between 0 and 9223372036854775806 then
    raise exception 'Invalid Equity proposal' using errcode = '22023';
  end if;
  -- The ledger head must be read from a fresh statement snapshot after acquiring the company lock.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity proposal requires read committed isolation' using errcode = '25000';
  end if;

  select m.* into grant_row from public.memberships as m
    where m.company_id = p_company_id and m.user_id = p_actor_id;
  if not opencharter_private.equity_proposal_grant_matches(grant_row, p_membership_id, p_membership_updated_at) then
    raise exception 'Equity proposal authority unavailable' using errcode = '42501';
  end if;

  -- Take this lock first in the posting operation as well. It serializes the first
  -- submission and its retries, including for an empty ledger with no posting to lock.
  perform 1 from public.companies where id = p_company_id for no key update;
  select m.* into grant_row from public.memberships as m
    where m.company_id = p_company_id and m.user_id = p_actor_id for share;
  if not opencharter_private.equity_proposal_grant_matches(grant_row, p_membership_id, p_membership_updated_at) then
    raise exception 'Equity proposal authority unavailable' using errcode = '42501';
  end if;

  if p_expected_revision <> coalesce((
    select max(ledger_revision) from public.equity_postings where company_id = p_company_id
  ), 0) then
    raise exception 'Equity ledger revision changed' using errcode = 'P0002';
  end if;
  perform opencharter_private.check_equity_proposal_input(
    p_company_id, p_intent, p_objects, p_evidence, p_import_context
  );
  if exists (
    select 1 from jsonb_array_elements(p_objects) as o(payload)
    join public.ocf_objects as saved on saved.company_id = p_company_id
      and opencharter_private.equity_ocf_id_sha256(saved.ocf_id) =
        opencharter_private.equity_ocf_id_sha256(o.payload ->> 'id')
  ) then
    raise exception 'Equity proposal object already posted' using errcode = '23505';
  end if;

  batch_digest := opencharter_private.equity_batch_sha256(p_company_id, p_intent, p_expected_revision, p_objects);
  select p.* into proposal from public.equity_proposals as p
    where p.company_id = p_company_id and p.submission_id = p_submission_id;
  if not found then
    proposal.id := gen_random_uuid();
    proposal.proposed_at := clock_timestamp();
  end if;
  review_digest := opencharter_private.equity_review_sha256(
    proposal.id, p_submission_id, p_actor_id, p_membership_id, p_membership_updated_at,
    proposal.proposed_at, batch_digest, p_evidence, p_import_context
  );

  if proposal.company_id is null then
    begin
      insert into public.equity_proposals (
        company_id, id, submission_id, proposed_by, proposer_membership_id, proposer_membership_updated_at,
        proposed_at, intent, expected_revision, objects, evidence, import_context, batch_sha256, review_sha256
      ) values (
        p_company_id, proposal.id, p_submission_id, p_actor_id, p_membership_id, p_membership_updated_at,
        proposal.proposed_at, p_intent, p_expected_revision, p_objects, p_evidence, p_import_context, batch_digest, review_digest
      );
      if not found then raise exception 'Proposal insert did not write a row'; end if;

      insert into public.events (company_id, kind, workspace_scope, payload, created_at, updated_at, created_by)
      values (p_company_id, 'equity.proposal.submitted', 'equity',
        jsonb_build_object('record_type', 'equity_proposal', 'record_id', proposal.id,
          'after', jsonb_build_object('status', 'submitted')),
        proposal.proposed_at, proposal.proposed_at, p_actor_id);
      if not found then raise exception 'Proposal event did not write a row'; end if;

      insert into public.audit_log (company_id, action, resource_type, resource_id, created_at, updated_at, created_by)
      values (p_company_id, 'equity.proposal.submitted', 'equity_proposal', proposal.id,
        proposal.proposed_at, proposal.proposed_at, p_actor_id);
      if not found then raise exception 'Proposal audit did not write a row'; end if;
    exception
      when serialization_failure or deadlock_detected then
        raise exception 'Equity proposal transaction retry required' using errcode = sqlstate;
      when others then
        raise exception 'Equity proposal storage unavailable' using errcode = 'P0001';
    end;
  elsif proposal.review_sha256 is distinct from review_digest then
    raise exception 'Equity proposal submission conflict' using errcode = '23505';
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'request_id', proposal.id, 'submission_id', p_submission_id,
    'actor_id', p_actor_id, 'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at,
    'intent', p_intent, 'expected_revision', p_expected_revision::text, 'proposed_at', proposal.proposed_at,
    'batch_sha256', encode(batch_digest, 'hex'), 'review_sha256', encode(review_digest, 'hex')
  );
end;
$$;

revoke all on function
  opencharter_private.equity_review_sha256(uuid, uuid, uuid, uuid, timestamptz, timestamptz, bytea, jsonb, jsonb),
  opencharter_private.equity_proposal_grant_matches(public.memberships, uuid, timestamptz),
  opencharter_private.check_equity_proposal_input(uuid, text, jsonb, jsonb, jsonb),
  public.record_equity_proposal(uuid, uuid, uuid, timestamptz, uuid, text, bigint, jsonb, jsonb, jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.record_equity_proposal(uuid, uuid, uuid, timestamptz, uuid, text, bigint, jsonb, jsonb, jsonb)
to service_role;
