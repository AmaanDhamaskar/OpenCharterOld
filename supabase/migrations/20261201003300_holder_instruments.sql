-- Resolve only exact instrument references covered by a live self-mapping and
-- the vault's own visibility rule. This helper never reads document contents.
create function opencharter_private.holder_instrument_access(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb,
  p_confirm boolean, p_issuance_row_id uuid, p_security_id text,
  p_document_id uuid, p_document_version_id uuid
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  membership public.memberships;
  stakeholder_ocf_id text;
  refs jsonb;
  audit_time timestamptz;
begin
  -- The definer resolves scoped records as their owner. Require the database
  -- role chosen by PostgREST, independently of the original caller's claims.
  if coalesce(nullif(current_setting('role', true), 'none'), session_user::text) is distinct from 'service_role' then
    raise exception 'Holder instrument worker required' using errcode = '42501';
  end if;

  if p_confirm and (p_issuance_row_id is null or p_security_id is null or p_security_id = ''
    or octet_length(p_security_id) > 65536 or p_document_id is null or p_document_version_id is null) then
    raise exception 'Invalid holder instrument selection' using errcode = '22023';
  end if;

  -- Reject an invalid identity before queueing, then follow the mapping and
  -- posting lock order. The T96 check also requires READ COMMITTED and T88 claims.
  perform opencharter_private.require_holder_replay_authority(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims
  );
  perform 1 from public.companies where id = p_company_id for no key update;
  select m.* into membership
  from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_recipient_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and u.email_confirmed_at is not null and not u.is_anonymous
    and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
  for share of m, u;
  if not found then
    raise exception 'Holder instrument authority unavailable' using errcode = '42501';
  end if;

  stakeholder_ocf_id := opencharter_private.require_holder_replay_authority(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims
  );
  if (select count(*) from opencharter_private.current_holder_assignments(
    p_company_id, null, p_stakeholder_id
  )) <> 1 then
    raise exception 'Holder instrument authority unavailable' using errcode = '42501';
  end if;

  -- Every T24 source is an Equity document. A mapping does not supply that
  -- scope. Keep the empty list independent of holder projection eligibility.
  refs := '[]'::jsonb;
  if opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, 'equity', false) then
    perform 1 from opencharter_private.holder_replay_ledger(p_company_id);
    with issuances as materialized (
      select o.id, o.posting_id, o.ocf_id, o.ledger_revision, o.position,
        o.payload -> 'stakeholder_id' as owner_id, o.payload ->> 'security_id' as security_id,
        count(*) over (partition by (o.payload ->> 'security_id') collate "C") as security_count
      from public.ocf_objects as o
      where o.company_id = p_company_id and o.object_type in (
        'TX_STOCK_ISSUANCE', 'TX_CONVERTIBLE_ISSUANCE', 'TX_PLAN_SECURITY_ISSUANCE',
        'TX_EQUITY_COMPENSATION_ISSUANCE', 'TX_WARRANT_ISSUANCE'
      ) and jsonb_typeof(o.payload -> 'security_id') = 'string' and octet_length(o.payload ->> 'security_id') between 1 and 65536
    ), links as materialized (
      -- Use the T24 journal association from the exact approved posting.
      select j.id as posting_id, e.transaction_id, e.kind, e.document_id, e.document_version_id,
        count(*) over (partition by j.id, e.transaction_id collate "C", e.kind) as link_count
      from public.equity_postings as j
      join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
        and a.request_id = j.request_id and a.decision = 'approve'
        and a.decided_by = j.approved_by and a.decided_at = j.approved_at
      join public.equity_proposals as p on p.company_id = a.company_id and p.id = a.request_id
        and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
        and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
        and p.proposed_by = j.proposed_by and p.proposed_at = j.proposed_at and p.batch_size = j.batch_size
      cross join lateral jsonb_to_recordset(p.evidence)
        as e(transaction_id text, kind text, document_id uuid, document_version_id uuid)
      where j.company_id = p_company_id
    ), holder_versions as (
      -- A version reused as a consent, a settlement parent link, or evidence
      -- for another holder is ambiguous in this holder-only view.
      select e.document_id, e.document_version_id
      from links as e
      left join issuances as i on i.posting_id = e.posting_id and i.ocf_id = e.transaction_id collate "C"
      group by e.document_id, e.document_version_id
      having bool_and(coalesce(e.kind = 'instrument' and e.link_count = 1
        and i.owner_id = to_jsonb(stakeholder_ocf_id) and i.security_count = 1, false))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'issuance_row_id', eligible.issuance_row_id, 'security_id', eligible.security_id,
      'document_id', eligible.document_id, 'document_version_id', eligible.document_version_id
    ) order by eligible.ledger_revision, eligible.position), '[]'::jsonb) into refs
    from (
      select i.id as issuance_row_id, i.security_id, d.id as document_id, v.id as document_version_id,
        i.ledger_revision, i.position
      from holder_versions as h
      join links as e using (document_id, document_version_id)
      join issuances as i on i.posting_id = e.posting_id and i.ocf_id = e.transaction_id collate "C"
      join public.documents as d on d.company_id = p_company_id and d.id = h.document_id
      join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
        and v.id = h.document_version_id
      where d.workspace_scope = 'equity' and not d.privileged
        and opencharter_private.vault_scope_visible(membership.role, membership.workspace_scopes, d.workspace_scope, d.privileged)
        and (not p_confirm or (i.id = p_issuance_row_id and i.security_id collate "C" = p_security_id
          and d.id = p_document_id and v.id = p_document_version_id))
      order by d.id
      for share of d
    ) as eligible;
  end if;

  if p_confirm and jsonb_array_length(refs) <> 1 then
    raise exception 'Holder instrument unavailable' using errcode = 'P0002';
  end if;
  if octet_length(refs::text) > 16777216 then
    raise exception 'Holder instrument reference limit exceeded' using errcode = '54000';
  end if;

  audit_time := clock_timestamp();
  insert into public.audit_log (company_id, action, resource_type, resource_id, details, created_by, created_at, updated_at)
  values (p_company_id,
    case when p_confirm then 'equity.holder_instrument.confirmed' else 'equity.holder_instrument.listed' end,
    'holder_instrument', case when p_confirm then p_document_id else gen_random_uuid() end,
    case when p_confirm then jsonb_build_object('document_version_id', p_document_version_id) else '{}'::jsonb end,
    p_recipient_id, audit_time, audit_time);
  if not found then
    raise exception 'Holder instrument audit unavailable';
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'recipient_id', p_recipient_id,
    'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at,
    'mapping_id', p_mapping_id, 'stakeholder_id', p_stakeholder_id, 'references', refs
  );
end;
$$;

create function public.list_holder_instruments(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
set timezone = 'UTC'
as $$
  select opencharter_private.holder_instrument_access(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims, false, null, null, null, null
  );
$$;

create function public.confirm_holder_instrument(
  p_company_id uuid, p_recipient_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_mapping_id uuid, p_stakeholder_id uuid, p_verified_claims jsonb,
  p_issuance_row_id uuid, p_security_id text, p_document_id uuid, p_document_version_id uuid
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
set timezone = 'UTC'
as $$
  select opencharter_private.holder_instrument_access(
    p_company_id, p_recipient_id, p_membership_id, p_membership_updated_at,
    p_mapping_id, p_stakeholder_id, p_verified_claims, true,
    p_issuance_row_id, p_security_id, p_document_id, p_document_version_id
  );
$$;

revoke all on function
  opencharter_private.holder_instrument_access(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, boolean, uuid, text, uuid, uuid),
  public.list_holder_instruments(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb),
  public.confirm_holder_instrument(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, uuid, text, uuid, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.list_holder_instruments(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb),
  public.confirm_holder_instrument(uuid, uuid, uuid, timestamptz, uuid, uuid, jsonb, uuid, text, uuid, uuid)
to service_role;

-- Require current Auth status in addition to the existing tenant admin policy.
create function opencharter_private.holder_instrument_audit_actor_verified()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u where u.id = opencharter_private.equity_review_actor()
      and u.email_confirmed_at is not null and not u.is_anonymous
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
  );
$$;

revoke all on function opencharter_private.holder_instrument_audit_actor_verified() from public, anon, authenticated, service_role;
grant execute on function opencharter_private.holder_instrument_audit_actor_verified() to authenticated;

create policy holder_instrument_audit_verified on public.audit_log as restrictive
  for select to authenticated using (
    resource_type <> 'holder_instrument' or (select opencharter_private.holder_instrument_audit_actor_verified())
  );
