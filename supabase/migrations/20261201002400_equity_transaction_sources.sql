-- The pinned OCF v1.2.1 Transactions file includes these two change events
-- alongside the schema-validated TX_ objects. Share this rule between writes and reads.
create function opencharter_private.is_equity_evidence_transaction(p_object_type text)
returns boolean
language sql
immutable
strict
set search_path = ''
as $$
  select starts_with(p_object_type, 'TX_')
    or p_object_type collate "C" in ('CE_STAKEHOLDER_RELATIONSHIP', 'CE_STAKEHOLDER_STATUS');
$$;

revoke all on function opencharter_private.is_equity_evidence_transaction(text)
  from public, anon, authenticated, service_role;

-- Replace the T19 validator in place, retaining its signature and privileges.
create or replace function opencharter_private.check_equity_proposal_input(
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
      where opencharter_private.is_equity_evidence_transaction(o.payload ->> 'object_type')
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

-- T23 commits the OCF rows and the journal that consumes the exact reviewed
-- request together. Project that immutable association without copying evidence.
create function public.read_posted_equity_evidence(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_transaction_row_ids uuid[]
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := opencharter_private.equity_review_actor();
  items jsonb;
begin
  if p_company_id is null or p_membership_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at)
    or p_transaction_row_ids is null or cardinality(p_transaction_row_ids) not between 1 and 250
    or array_ndims(p_transaction_row_ids) <> 1 then
    raise exception 'Invalid Equity evidence read' using errcode = '22023';
  end if;
  if (select count(distinct ids.id) from unnest(p_transaction_row_ids) as ids(id))
    <> cardinality(p_transaction_row_ids) then
    raise exception 'Invalid Equity evidence read' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity evidence read requires read committed isolation' using errcode = '25000';
  end if;
  if actor is null or not opencharter_private.has_scope(p_company_id, 'equity') or not exists (
    select 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = actor
      and m.id = p_membership_id and m.updated_at = p_membership_updated_at
  ) then
    raise exception 'Equity evidence authority unavailable' using errcode = '42501';
  end if;

  with transactions as materialized (
    select o.id, o.posting_id, o.ocf_id, ids.ordinal
    from unnest(p_transaction_row_ids) with ordinality as ids(id, ordinal)
    join public.ocf_objects as o on o.company_id = p_company_id and o.id = ids.id
    where opencharter_private.is_equity_evidence_transaction(o.object_type)
  ), links as materialized (
    select j.id as posting_id, e.transaction_id, e.kind, jsonb_build_object(
      'document_id', v.document_id, 'document_version_id', v.id
    ) as vault_version
    from (select distinct t.posting_id from transactions as t) as batch
    join public.equity_postings as j on j.company_id = p_company_id and j.id = batch.posting_id
    join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
      and a.request_id = j.request_id and a.decision = 'approve'
      and a.decided_by = j.approved_by and a.decided_at = j.approved_at
    join public.equity_proposals as p on p.company_id = a.company_id and p.id = a.request_id
      and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
      and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
    cross join lateral jsonb_to_recordset(p.evidence)
      as e(transaction_id text, kind text, document_id uuid, document_version_id uuid)
    join public.documents as d on d.company_id = p.company_id and d.id = e.document_id
      and d.workspace_scope = 'equity' and not d.privileged
    join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
      and v.id = e.document_version_id
  )
  select jsonb_agg(jsonb_build_object(
    'transaction_row_id', t.id, 'instrument', i.vault_version, 'consent', c.vault_version
  ) order by t.ordinal) into items
  from transactions as t
  left join links as i on i.posting_id = t.posting_id and i.transaction_id collate "C" = t.ocf_id
    and i.kind = 'instrument'
  left join links as c on c.posting_id = t.posting_id and c.transaction_id collate "C" = t.ocf_id
    and c.kind = 'consent';

  if jsonb_array_length(items) is distinct from cardinality(p_transaction_row_ids) then
    raise exception 'Equity transactions unavailable' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'company_id', p_company_id, 'actor_id', actor, 'membership_id', p_membership_id,
    'membership_updated_at', p_membership_updated_at, 'items', items
  );
end;
$$;

revoke all on function public.read_posted_equity_evidence(uuid, uuid, timestamptz, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.read_posted_equity_evidence(uuid, uuid, timestamptz, uuid[])
  to authenticated;
