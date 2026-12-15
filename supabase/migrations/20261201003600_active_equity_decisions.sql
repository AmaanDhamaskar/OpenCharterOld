-- Lock the live Auth row against status changes through the transaction.
-- Call only from the existing write entry points after the company lock.
create function opencharter_private.lock_active_equity_account(p_user_id uuid)
returns boolean
language sql
volatile
set search_path = ''
as $$
  select exists (
    select 1 from auth.users as u where u.id = p_user_id
      and u.is_anonymous is false and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
    for share of u
  );
$$;

revoke all on function opencharter_private.lock_active_equity_account(uuid)
from public, anon, authenticated, service_role;

create or replace function public.record_equity_proposal(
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
  if not opencharter_private.lock_active_equity_account(p_actor_id) then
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

create or replace function public.record_equity_decision(
  p_company_id uuid, p_request_id uuid, p_review_sha256 text, p_decision text,
  p_membership_id uuid, p_membership_updated_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid := opencharter_private.equity_review_actor();
  decider_grant public.memberships;
  proposer_grant public.memberships;
  proposal record;
  decision_id uuid;
  decision_time timestamptz;
  status text;
  event_kind text;
begin
  if actor is null then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  if p_company_id is null or p_request_id is null or p_membership_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at)
    or p_decision is null or p_decision collate "C" not in ('approve', 'reject')
    or p_review_sha256 is null or octet_length(p_review_sha256) <> 64
    or p_review_sha256 collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Equity decision' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity decision requires read committed isolation' using errcode = '25000';
  end if;

  -- Verify the exact admin grant without locking before entering the company lock queue.
  perform 1 from public.memberships as m
    where m.company_id = p_company_id and m.user_id = actor and m.role = 'admin'
      and m.id = p_membership_id and m.updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  -- Use the same lock order as proposal creation and posting: company, grants, ledger.
  -- Commands after the company lock see fresh state at READ COMMITTED.
  perform 1 from public.companies where id = p_company_id for no key update;
  select m.* into decider_grant from public.memberships as m
    where m.company_id = p_company_id and m.user_id = actor for share;
  if not found or decider_grant.role <> 'admin'
    or decider_grant.id <> p_membership_id or decider_grant.updated_at <> p_membership_updated_at then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  select p.proposed_by, p.proposer_membership_id, p.proposer_membership_updated_at,
    p.intent, p.expected_revision, p.review_sha256
  into proposal from public.equity_proposals as p
  where p.company_id = p_company_id and p.id = p_request_id;
  if not found or proposal.review_sha256 <> decode(p_review_sha256, 'hex') then
    raise exception 'Equity review unavailable or changed' using errcode = 'P0002';
  end if;

  select m.* into proposer_grant from public.memberships as m
    where m.company_id = p_company_id and m.user_id = proposal.proposed_by for share;
  if not opencharter_private.equity_proposal_grant_matches(
    proposer_grant, proposal.proposer_membership_id, proposal.proposer_membership_updated_at
  ) then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  if not opencharter_private.lock_active_equity_account(actor) then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;
  if not opencharter_private.lock_active_equity_account(proposal.proposed_by) then
    raise exception 'Equity decision authority unavailable' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.equity_decisions where company_id = p_company_id and request_id = p_request_id
  ) then
    raise exception 'Equity request already decided' using errcode = '23505';
  end if;
  if proposal.expected_revision <> coalesce((
    select max(ledger_revision) from public.equity_postings where company_id = p_company_id
  ), 0) then
    raise exception 'Equity ledger revision changed' using errcode = 'P0002';
  end if;

  decision_time := clock_timestamp();
  status := case p_decision when 'approve' then 'approved' else 'rejected' end;
  event_kind := 'equity.proposal.' || status;

  begin
    insert into public.equity_decisions (
      company_id, request_id, review_sha256, decided_by, decider_membership_id,
      decider_membership_updated_at, decision, decided_at
    ) values (
      p_company_id, p_request_id, proposal.review_sha256, actor, decider_grant.id,
      decider_grant.updated_at, p_decision, decision_time
    ) returning id into strict decision_id;

    insert into public.events (company_id, kind, workspace_scope, payload, created_at, updated_at, created_by)
    values (p_company_id, event_kind, 'equity',
      jsonb_build_object('record_type', 'equity_proposal', 'record_id', p_request_id,
        'after', jsonb_build_object('status', status)),
      decision_time, decision_time, actor);
    if not found then raise exception 'Equity decision event did not write a row'; end if;

    insert into public.audit_log (company_id, action, resource_type, resource_id, created_at, updated_at, created_by)
    values (p_company_id, event_kind, 'equity_proposal', p_request_id, decision_time, decision_time, actor);
    if not found then raise exception 'Equity decision audit did not write a row'; end if;
  exception
    when serialization_failure or deadlock_detected then
      raise exception 'Equity decision transaction retry required' using errcode = sqlstate;
    when others then
      raise exception 'Equity decision storage unavailable' using errcode = 'P0001';
  end;

  return jsonb_build_object(
    'company_id', p_company_id, 'request_id', p_request_id, 'decision_id', decision_id,
    'actor_id', actor, 'membership_id', decider_grant.id, 'membership_updated_at', decider_grant.updated_at,
    'decision', p_decision, 'decided_at', decision_time, 'intent', proposal.intent,
    'expected_revision', proposal.expected_revision::text, 'review_sha256', encode(proposal.review_sha256, 'hex')
  );
end;
$$;

create or replace function public.commit_equity_posting(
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

  if not opencharter_private.lock_active_equity_account(p_actor_id) then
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

    if not opencharter_private.lock_active_equity_account(proposal.proposed_by) then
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

create or replace function public.record_holder_mapping_decision(
  p_company_id uuid, p_actor_id uuid, p_actor_membership_id uuid, p_actor_membership_updated_at timestamptz,
  p_recipient_id uuid, p_recipient_membership_id uuid, p_recipient_membership_updated_at timestamptz,
  p_stakeholder_id uuid, p_expected_revision bigint, p_action text, p_mapping_id uuid, p_approved boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  decision public.holder_mapping_decisions;
  audit_id uuid;
begin
  if p_company_id is null or p_actor_id is null or p_actor_membership_id is null
    or p_actor_membership_updated_at is null or not isfinite(p_actor_membership_updated_at)
    or p_recipient_id is null or p_recipient_membership_id is null
    or p_recipient_membership_updated_at is null or not isfinite(p_recipient_membership_updated_at)
    or p_stakeholder_id is null or p_expected_revision is null or p_expected_revision < 0
    or p_action is null or p_action collate "C" not in ('assign', 'revoke')
    or (p_action = 'revoke') <> (p_mapping_id is not null) then
    raise exception 'Invalid holder mapping decision' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Holder mapping requires read committed isolation' using errcode = '25000';
  end if;

  -- Reject an unauthorized caller before taking any tenant lock.
  if p_approved is distinct from true or p_actor_id is distinct from opencharter_private.equity_review_actor()
    or not exists (
      select 1 from public.memberships as m join auth.users as u on u.id = m.user_id
      where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
        and m.id = p_actor_membership_id and m.updated_at = p_actor_membership_updated_at
        and u.email_confirmed_at is not null and not u.is_anonymous
    ) then
    raise exception 'Holder mapping approval unavailable' using errcode = '42501';
  end if;

  -- Serialize decisions and lock both grants and Auth rows against direct edits.
  -- A recipient's account status only limits assignments.
  perform 1 from public.companies where id = p_company_id for no key update;
  perform 1 from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
    and m.id = p_actor_membership_id and m.updated_at = p_actor_membership_updated_at
    and u.email_confirmed_at is not null and u.is_anonymous is false and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= clock_timestamp())
  for share of m, u;
  if not found then
    raise exception 'Holder mapping approval unavailable' using errcode = '42501';
  end if;
  perform 1 from public.memberships as m join auth.users as u on u.id = m.user_id
  where m.company_id = p_company_id and m.user_id = p_recipient_id
    and m.id = p_recipient_membership_id and m.updated_at = p_recipient_membership_updated_at
    and (p_action = 'revoke' or (
      u.email_confirmed_at is not null and u.is_anonymous is false and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= clock_timestamp())
    ))
  for share of m, u;
  if not found then
    raise exception 'Holder mapping recipient unavailable' using errcode = 'P0002';
  end if;
  if p_expected_revision <> opencharter_private.holder_mapping_revision(p_company_id) then
    raise exception 'Holder mapping revision changed' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.ocf_objects as o
    where o.company_id = p_company_id and o.id = p_stakeholder_id and o.object_type = 'STAKEHOLDER'
  ) then
    raise exception 'Holder mapping stakeholder unavailable' using errcode = 'P0002';
  end if;

  if p_action = 'assign' then
    if exists (
      select 1 from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, p_stakeholder_id)
    ) then
      raise exception 'Holder mapping already in use' using errcode = '23505';
    end if;
  elsif not exists (
    select 1 from opencharter_private.current_holder_assignments(p_company_id, p_recipient_id, null) as a
    where a.id = p_mapping_id and a.stakeholder_id = p_stakeholder_id
      and a.recipient_membership_id = p_recipient_membership_id
      and a.recipient_membership_updated_at = p_recipient_membership_updated_at
  ) then
    raise exception 'Holder mapping to revoke unavailable' using errcode = 'P0002';
  end if;

  insert into public.holder_mapping_decisions (
    company_id, revision, recipient_id, recipient_membership_id, recipient_membership_updated_at,
    stakeholder_id, revokes_mapping_id, actor_membership_id, actor_membership_updated_at, created_by, created_at
  ) values (
    p_company_id, p_expected_revision + 1, p_recipient_id, p_recipient_membership_id, p_recipient_membership_updated_at,
    p_stakeholder_id, p_mapping_id, p_actor_membership_id, p_actor_membership_updated_at, p_actor_id, clock_timestamp()
  ) returning * into strict decision;

  -- Give each decision its own audit reference so an audit reader cannot link
  -- a revocation to the assignment UUID or recover the holder association.
  insert into public.audit_log (
    company_id, action, resource_type, resource_id, created_by, created_at, updated_at
  ) values (
    p_company_id, case p_action when 'assign' then 'equity.holder_mapping.assigned'
      else 'equity.holder_mapping.revoked' end,
    'holder_mapping', decision.audit_reference, p_actor_id, decision.created_at, decision.created_at
  ) returning id into strict audit_id;

  return jsonb_build_object(
    'company_id', p_company_id, 'decision_id', decision.id, 'revision', decision.revision::text,
    'mapping_id', coalesce(p_mapping_id, decision.id), 'action', p_action, 'decided_at', decision.created_at,
    'audit_id', audit_id
  );
end;
$$;
