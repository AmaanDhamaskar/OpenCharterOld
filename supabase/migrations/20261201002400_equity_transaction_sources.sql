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
    where starts_with(o.object_type, 'TX_')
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
