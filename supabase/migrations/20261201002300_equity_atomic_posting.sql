-- Match the row_to_json encoding of the T25 PostgREST projection, including
-- duplicated object IDs, JSON string escaping, UTF-8 and the revision cast.
create function opencharter_private.equity_ledger_row_bytes(
  p_company_id uuid, p_id uuid, p_revision bigint, p_position integer, p_source text, p_payload jsonb
)
returns integer
language sql
immutable
strict
set search_path = ''
as $$
  select octet_length(row_to_json(projected)::text)
  from (select p_company_id as company_id, p_id as id, p_revision::text as ledger_revision,
    p_position as position, p_source as source, p_payload ->> 'object_type' as object_type,
    p_payload ->> 'id' as ocf_id, p_payload as payload) as projected;
$$;

create function public.commit_equity_posting(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_decision_id uuid, p_expected_revision bigint, p_intent text,
  p_review_sha256 text, p_batch_sha256 text, p_validated_objects jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  approver_grant public.memberships;
  proposer_grant public.memberships;
  proposal public.equity_proposals;
  approval public.equity_decisions;
  posting public.equity_postings;
  next_revision bigint;
  projected_rows bigint;
  projected_bytes bigint;
  inserted_rows bigint;
  posting_time timestamptz;
  event_kind constant text := 'equity.posting.committed';
begin
  perform opencharter_private.require_equity_read_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  perform opencharter_private.check_equity_read_target(p_request_id, p_expected_revision, p_review_sha256);
  if p_decision_id is null or p_intent is null or p_intent collate "C" not in ('post_native', 'import_ocf')
    or p_batch_sha256 is null or octet_length(p_batch_sha256) <> 64
    or p_batch_sha256 collate "C" !~ '^[0-9a-f]{64}$'
    or (p_validated_objects is not null and (jsonb_typeof(p_validated_objects) <> 'array'
      or octet_length(p_validated_objects::text) > 8388608)) then
    raise exception 'Invalid Equity posting input' using errcode = '22023';
  end if;

  -- Serialize contenders and use a fresh statement snapshot after waiting.
  perform 1 from public.companies where id = p_company_id for no key update;
  select m.* into approver_grant from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id for share;
  if not found or approver_grant.role <> 'admin' or approver_grant.id <> p_membership_id
    or approver_grant.updated_at <> p_membership_updated_at then
    raise exception 'Equity posting authority unavailable' using errcode = '42501';
  end if;

  select d.* into approval from public.equity_decisions as d
  where d.company_id = p_company_id and d.request_id = p_request_id and d.id = p_decision_id
    and d.decision = 'approve' and d.review_sha256 = decode(p_review_sha256, 'hex')
    and d.decided_by = p_actor_id and d.decider_membership_id = p_membership_id
    and d.decider_membership_updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity posting approval unavailable' using errcode = 'P0002';
  end if;

  select p.* into proposal from public.equity_proposals as p
  where p.company_id = p_company_id and p.id = p_request_id and p.review_sha256 = approval.review_sha256
    and p.expected_revision = p_expected_revision and p.intent = p_intent
    and p.batch_sha256 = decode(p_batch_sha256, 'hex');
  if not found or (p_validated_objects is not null and (
    p_validated_objects is distinct from proposal.objects or proposal.batch_sha256 is distinct from
      opencharter_private.equity_batch_sha256(p_company_id, p_intent, p_expected_revision, p_validated_objects)
  )) then
    raise exception 'Equity posting batch unavailable or changed' using errcode = 'P0002';
  end if;
  next_revision := p_expected_revision + 1;

  -- The posting journal's unique request and approval keys are the consumption
  -- record. A retry can recover the exact result even after the head advances.
  select posted.* into posting from public.equity_postings as posted
  where posted.company_id = p_company_id and posted.request_id = p_request_id;
  if found then
    if posting.approval_id <> p_decision_id or posting.ledger_revision <> next_revision
      or posting.batch_sha256 <> proposal.batch_sha256 or posting.intent <> proposal.intent
      or posting.approved_by <> approval.decided_by or posting.approved_at <> approval.decided_at
      or posting.proposed_by <> proposal.proposed_by or posting.proposed_at <> proposal.proposed_at
      or posting.batch_size <> proposal.batch_size then
      raise exception 'Equity posting receipt unavailable' using errcode = 'P0002';
    end if;
  else
    if p_validated_objects is null or p_expected_revision <> opencharter_private.equity_read_head(p_company_id) then
      raise exception 'Equity posting input or ledger revision unavailable' using errcode = 'P0002';
    end if;

    select m.* into proposer_grant from public.memberships as m
    where m.company_id = p_company_id and m.user_id = proposal.proposed_by for share;
    if not opencharter_private.equity_proposal_grant_matches(
      proposer_grant, proposal.proposer_membership_id, proposal.proposer_membership_updated_at
    ) then
      raise exception 'Equity posting authority unavailable' using errcode = '42501';
    end if;

    -- The proposal binds each link to a transaction. Recheck the current
    -- catalog metadata and exact immutable version before using that evidence.
    if (select count(*) from (
      select d.id
      from jsonb_to_recordset(proposal.evidence) as e(document_id uuid, document_version_id uuid)
      join public.documents as d on d.company_id = p_company_id and d.id = e.document_id
      join public.document_versions as v
        on v.company_id = d.company_id and v.document_id = d.id and v.id = e.document_version_id
      where d.workspace_scope = 'equity' and not d.privileged
      order by d.id
      for share of d
    ) as locked_links) <> jsonb_array_length(proposal.evidence) then
      raise exception 'Equity posting evidence unavailable' using errcode = 'P0002';
    end if;

    if exists (
      select 1 from jsonb_array_elements(proposal.objects) as item(payload)
      join public.ocf_objects as stored on stored.company_id = p_company_id
        and opencharter_private.equity_ocf_id_sha256(stored.ocf_id) =
          opencharter_private.equity_ocf_id_sha256(item.payload ->> 'id')
    ) then
      raise exception 'Equity object ID already used' using errcode = '23505';
    end if;

    if exists (
      select 1 from jsonb_array_elements(proposal.objects) as item(payload)
      where jsonb_path_exists(item.payload, 'strict $.** ? (@.type() == "number" &&
        (@.floor() != @ || @ < -9007199254740991 || @ > 9007199254740991))'::jsonpath)
    ) then
      raise exception 'Equity payload numbers exceed the ledger reader limits' using errcode = '22023';
    end if;

    select count(*) + proposal.batch_size, coalesce(sum(opencharter_private.equity_ledger_row_bytes(
      o.company_id, o.id, o.ledger_revision, o.position, o.source, o.payload
    )), 0)
    into projected_rows, projected_bytes
    from public.ocf_objects as o where o.company_id = p_company_id;
    if projected_rows > 5000 then
      raise exception 'Equity ledger row limit exceeded' using errcode = '54000';
    end if;

    -- Every database-generated row UUID occupies the same wire bytes.
    select projected_bytes + sum(opencharter_private.equity_ledger_row_bytes(
      p_company_id, '00000000-0000-0000-0000-000000000000', next_revision,
      item.position::integer, proposal.source, item.payload
    ))
    into projected_bytes from jsonb_array_elements(proposal.objects) with ordinality as item(payload, position);
    -- PostgREST uses json_agg: one comma per adjacent row and two brackets per
    -- page. Budget two bytes per row plus two per page to cover separators.
    if projected_bytes + 2 * projected_rows + 2 * ((projected_rows + 249) / 250) > 16777216 then
      raise exception 'Equity ledger byte limit exceeded' using errcode = '54000';
    end if;

    posting_time := clock_timestamp();
    begin
      -- Fill the complete batch before checking T06's deferred digest constraint.
      set constraints public.equity_postings_complete deferred;
      insert into public.equity_postings (
        company_id, ledger_revision, request_id, approval_id, proposed_by, approved_by, proposed_at,
        approved_at, posted_at, intent, batch_size, batch_sha256
      ) values (
        p_company_id, next_revision, proposal.id, approval.id, proposal.proposed_by, approval.decided_by,
        proposal.proposed_at, approval.decided_at, posting_time, proposal.intent, proposal.batch_size, proposal.batch_sha256
      ) returning * into strict posting;

      insert into public.ocf_objects (
        company_id, posting_id, ledger_revision, source, batch_size, position, object_type, ocf_id, payload
      )
      select p_company_id, posting.id, next_revision, posting.source, posting.batch_size, item.position::integer,
        item.payload ->> 'object_type', item.payload ->> 'id', item.payload
      from jsonb_array_elements(proposal.objects) with ordinality as item(payload, position)
      order by item.position;
      get diagnostics inserted_rows = row_count;
      if inserted_rows <> proposal.batch_size then raise exception 'Equity objects did not write all rows'; end if;
      set constraints public.equity_postings_complete immediate;
      set constraints public.equity_postings_complete deferred;

      insert into public.events (company_id, kind, workspace_scope, payload, created_at, updated_at, created_by)
      values (p_company_id, event_kind, 'equity', jsonb_build_object(
        'record_type', 'equity_posting', 'record_id', posting.id,
        'after', jsonb_build_object('ledger_revision', next_revision::text)
      ), posting_time, posting_time, approval.decided_by);
      if not found then raise exception 'Equity posting event did not write a row'; end if;

      insert into public.audit_log (company_id, action, resource_type, resource_id, created_at, updated_at, created_by)
      values (p_company_id, event_kind, 'equity_posting', posting.id, posting_time, posting_time, approval.decided_by);
      if not found then raise exception 'Equity posting audit did not write a row'; end if;
    exception
      when serialization_failure or deadlock_detected then
        raise exception 'Equity posting transaction retry required' using errcode = sqlstate;
      when others then
        raise exception 'Equity posting storage unavailable' using errcode = 'P0001';
    end;
  end if;

  return jsonb_build_object(
    'company_id', p_company_id, 'actor_id', p_actor_id, 'membership_id', p_membership_id,
    'membership_updated_at', p_membership_updated_at, 'intent', proposal.intent,
    'expected_revision', proposal.expected_revision::text, 'request_id', proposal.id, 'decision_id', approval.id,
    'review_sha256', encode(proposal.review_sha256, 'hex'), 'batch_sha256', encode(proposal.batch_sha256, 'hex'),
    'posting_id', posting.id, 'ledger_revision', posting.ledger_revision::text, 'posted_at', posting.posted_at
  );
end;
$$;

revoke all on function
  opencharter_private.equity_ledger_row_bytes(uuid, uuid, bigint, integer, text, jsonb),
  public.commit_equity_posting(uuid, uuid, uuid, timestamptz, uuid, uuid, bigint, text, text, text, jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.commit_equity_posting(uuid, uuid, uuid, timestamptz, uuid, uuid, bigint, text, text, text, jsonb)
to service_role;
