create function public.authorize_equity_export(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_ledger_revision bigint, p_format text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  first_import_revision bigint;
  last_import_revision bigint;
  import_context jsonb;
  import_manifest jsonb;
  audit_id uuid;
  authorized_at timestamptz;
begin
  if p_company_id is null or p_actor_id is null or p_membership_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at)
    or p_ledger_revision is null or p_ledger_revision < 0
    or p_format is null or p_format collate "C" not in ('ocf', 'csv') then
    raise exception 'Invalid Equity export request' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity export requires read committed isolation' using errcode = '25000';
  end if;

  -- Reject ineligible requests before taking a tenant lock.
  if opencharter_private.equity_review_actor() is distinct from p_actor_id
    or not opencharter_private.has_scope(p_company_id, 'equity')
    or not exists (
      select 1 from public.memberships as m
      where m.company_id = p_company_id and m.user_id = p_actor_id
        and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    ) then
    raise exception 'Equity export authority unavailable' using errcode = '42501';
  end if;

  -- Use the posting lock order and a fresh snapshot after waiting. Hold the
  -- membership row against edits or removal until the audit transaction ends.
  perform 1 from public.companies where id = p_company_id for no key update;
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at
  for share;
  if not found or not opencharter_private.has_scope(p_company_id, 'equity') then
    raise exception 'Equity export authority unavailable' using errcode = '42501';
  end if;
  if p_ledger_revision <> opencharter_private.equity_read_head(p_company_id) then
    raise exception 'Equity export ledger revision unavailable' using errcode = 'P0002';
  end if;

  if p_format = 'ocf' then
    select min(j.ledger_revision), max(j.ledger_revision)
    into first_import_revision, last_import_revision
    from public.equity_postings as j
    where j.company_id = p_company_id and j.intent = 'import_ocf'
      and j.ledger_revision <= p_ledger_revision;
    if first_import_revision is distinct from last_import_revision then
      raise exception 'Equity export manifest unavailable' using errcode = 'P0002';
    end if;
    if first_import_revision is not null then
      -- Follow the posted approval and its review digest to the exact import.
      -- Select the metadata used by the encoder without exposing the journal.
      select p.import_context into import_context
      from public.equity_postings as j
      join public.equity_decisions as a on a.company_id = j.company_id and a.id = j.approval_id
        and a.request_id = j.request_id and a.decision = 'approve'
        and a.decided_by = j.approved_by and a.decided_at = j.approved_at
      join public.equity_proposals as p on p.company_id = j.company_id and p.id = j.request_id
        and p.review_sha256 = a.review_sha256 and p.batch_sha256 = j.batch_sha256
        and p.intent = j.intent and p.expected_revision = j.ledger_revision - 1
        and p.proposed_by = j.proposed_by and p.proposed_at = j.proposed_at
      where j.company_id = p_company_id and j.ledger_revision = first_import_revision;
      if jsonb_typeof(import_context -> 'as_of') is distinct from 'string'
        or jsonb_typeof(import_context -> 'generated_at') is distinct from 'string'
        or (case when jsonb_typeof(import_context -> 'comments') = 'array' then exists (
          select 1 from jsonb_array_elements(import_context -> 'comments') as c(comment)
          where jsonb_typeof(c.comment) <> 'string'
        ) else import_context ? 'comments' end) then
        raise exception 'Equity export manifest unavailable' using errcode = 'P0002';
      end if;

      import_manifest := jsonb_build_object(
        'ledger_revision', first_import_revision::text,
        'metadata', jsonb_build_object(
          'as_of', import_context -> 'as_of', 'generated_at', import_context -> 'generated_at'
        ) || case when import_context ? 'comments'
          then jsonb_build_object('comments', import_context -> 'comments')
          else '{}'::jsonb end
      );
    end if;
  end if;

  begin
    authorized_at := clock_timestamp();
    insert into public.audit_log (
      company_id, action, resource_type, resource_id, details, created_at, updated_at, created_by
    ) values (
      p_company_id, 'equity.export.authorized', 'equity_ledger', p_company_id,
      jsonb_build_object('ledger_revision', p_ledger_revision::text, 'format', p_format),
      authorized_at, authorized_at, p_actor_id
    ) returning id, created_at into strict audit_id, authorized_at;
  exception
    when serialization_failure or deadlock_detected then
      raise exception 'Equity export transaction retry required' using errcode = sqlstate;
    when others then
      raise exception 'Equity export audit unavailable' using errcode = 'P0001';
  end;

  return jsonb_build_object(
    'company_id', p_company_id, 'actor_id', p_actor_id, 'membership_id', p_membership_id,
    'membership_updated_at', p_membership_updated_at, 'ledger_revision', p_ledger_revision::text,
    'format', p_format, 'audit_id', audit_id, 'authorized_at', authorized_at,
    'import_manifest', import_manifest
  );
end;
$$;

revoke all on function public.authorize_equity_export(uuid, uuid, uuid, timestamptz, bigint, text)
  from public, anon, authenticated, service_role;
grant execute on function public.authorize_equity_export(uuid, uuid, uuid, timestamptz, bigint, text)
  to authenticated;
