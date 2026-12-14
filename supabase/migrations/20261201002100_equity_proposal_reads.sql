-- Reads use one statement snapshot and take no company or membership row locks.
-- Decision and posting must independently recheck authority and head under their locks.
create index equity_proposals_review_page_idx
  on public.equity_proposals (company_id, expected_revision, proposed_at desc, id desc);

create function opencharter_private.equity_review_actor()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case when auth.jwt() ->> 'is_anonymous' is distinct from 'true' then auth.uid() end;
$$;

create function opencharter_private.require_equity_read_admin(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_actor_id is null then
    raise exception 'Equity read authority unavailable' using errcode = '42501';
  end if;
  if p_company_id is null or p_membership_id is null
    or p_membership_updated_at is null or not isfinite(p_membership_updated_at) then
    raise exception 'Invalid Equity read' using errcode = '22023';
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Equity read requires read committed isolation' using errcode = '25000';
  end if;
  perform 1 from public.memberships as m
  where m.company_id = p_company_id and m.user_id = p_actor_id and m.role = 'admin'
    and m.id = p_membership_id and m.updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity read authority unavailable' using errcode = '42501';
  end if;
end;
$$;

create function opencharter_private.check_equity_read_target(
  p_request_id uuid, p_expected_revision bigint, p_review_sha256 text
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_request_id is null or p_expected_revision is null
    or p_expected_revision not between 0 and 9223372036854775806
    or p_review_sha256 is null or octet_length(p_review_sha256) <> 64
    or p_review_sha256 collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Equity read' using errcode = '22023';
  end if;
end;
$$;

create function opencharter_private.equity_read_head(p_company_id uuid)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(max(ledger_revision), 0)
  from public.equity_postings
  where company_id = p_company_id;
$$;

create function opencharter_private.equity_proposal_available(p public.equity_proposals)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships as m
    where m.company_id = p.company_id and m.user_id = p.proposed_by
      and opencharter_private.equity_proposal_grant_matches(
        m, p.proposer_membership_id, p.proposer_membership_updated_at
      )
  ) and not exists (
    select 1
    from jsonb_to_recordset(p.evidence) as e(document_id uuid, document_version_id uuid)
    where not exists (
      select 1 from public.document_versions as v
      join public.documents as d on d.company_id = v.company_id and d.id = v.document_id
      where v.company_id = p.company_id and v.document_id = e.document_id
        and v.id = e.document_version_id and d.workspace_scope = 'equity' and not d.privileged
    )
  );
$$;

create function opencharter_private.equity_proposal_review_summary(p public.equity_proposals)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'company_id', p.company_id, 'request_id', p.id, 'submission_id', p.submission_id,
    'proposed_by', p.proposed_by, 'proposer_membership_id', p.proposer_membership_id,
    'proposer_membership_updated_at', p.proposer_membership_updated_at, 'proposed_at', p.proposed_at,
    'intent', p.intent, 'source', p.source, 'expected_revision', p.expected_revision::text,
    'batch_size', p.batch_size, 'batch_sha256', encode(p.batch_sha256, 'hex'),
    'review_sha256', encode(p.review_sha256, 'hex')
  );
$$;

create function opencharter_private.equity_proposal_review_contents(p public.equity_proposals)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select opencharter_private.equity_proposal_review_summary(p) || jsonb_build_object(
    'objects', p.objects, 'evidence', p.evidence, 'evidence_count', jsonb_array_length(p.evidence),
    'import_context', p.import_context
  );
$$;

create function opencharter_private.equity_decision_read_receipt(
  p public.equity_proposals, d public.equity_decisions
)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'company_id', d.company_id, 'request_id', d.request_id, 'decision_id', d.id,
    'actor_id', d.decided_by, 'membership_id', d.decider_membership_id,
    'membership_updated_at', d.decider_membership_updated_at,
    'decision', d.decision, 'decided_at', d.decided_at, 'intent', p.intent,
    'expected_revision', p.expected_revision::text, 'review_sha256', encode(d.review_sha256, 'hex')
  );
$$;

create function public.list_pending_equity_proposals(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_expected_revision bigint, p_limit integer default 25,
  p_before_proposed_at timestamptz default null, p_before_request_id uuid default null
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
  result jsonb;
begin
  perform opencharter_private.require_equity_read_admin(p_company_id, actor, p_membership_id, p_membership_updated_at);
  if p_expected_revision is null or p_expected_revision not between 0 and 9223372036854775806
    or p_limit is null or p_limit not between 1 and 50
    or (p_before_proposed_at is null) <> (p_before_request_id is null)
    or (p_before_proposed_at is not null and not isfinite(p_before_proposed_at)) then
    raise exception 'Invalid Equity read' using errcode = '22023';
  end if;
  if p_expected_revision <> opencharter_private.equity_read_head(p_company_id) then
    raise exception 'Equity review unavailable' using errcode = 'P0002';
  end if;

  with candidates as (
    select p as proposal, p.proposed_at, p.id
    from public.equity_proposals as p
    where p.company_id = p_company_id and p.expected_revision = p_expected_revision
      and (p_before_request_id is null or (p.proposed_at, p.id) < (p_before_proposed_at, p_before_request_id))
      and not exists (
        select 1 from public.equity_decisions as d where d.company_id = p.company_id and d.request_id = p.id
      )
      and not exists (
        select 1 from public.equity_postings as posted where posted.company_id = p.company_id and posted.request_id = p.id
      )
      and opencharter_private.equity_proposal_available(p)
    order by p.proposed_at desc, p.id desc
    limit p_limit + 1
  ), page as (
    select *, row_number() over (order by proposed_at desc, id desc) as position from candidates
  )
  select jsonb_build_object(
    'company_id', p_company_id, 'actor_id', actor,
    'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at,
    'expected_revision', p_expected_revision::text,
    'items', coalesce(jsonb_agg(opencharter_private.equity_proposal_review_summary(proposal)
      order by position) filter (where position <= p_limit), '[]'::jsonb),
    'item_count', least(count(*), p_limit), 'has_more', count(*) > p_limit
  ) into result from page;

  return result;
end;
$$;

create function public.read_pending_equity_proposal(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_expected_revision bigint, p_review_sha256 text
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
  proposal public.equity_proposals;
begin
  perform opencharter_private.require_equity_read_admin(p_company_id, actor, p_membership_id, p_membership_updated_at);
  perform opencharter_private.check_equity_read_target(p_request_id, p_expected_revision, p_review_sha256);
  select p.* into proposal
  from public.equity_proposals as p
  where p.company_id = p_company_id and p.id = p_request_id
    and p.expected_revision = p_expected_revision and p.review_sha256 = decode(p_review_sha256, 'hex')
    and p_expected_revision = opencharter_private.equity_read_head(p_company_id)
    and not exists (
      select 1 from public.equity_decisions as d where d.company_id = p.company_id and d.request_id = p.id
    )
    and not exists (
      select 1 from public.equity_postings as posted where posted.company_id = p.company_id and posted.request_id = p.id
    );
  if not found or not opencharter_private.equity_proposal_available(proposal) then
    raise exception 'Equity review unavailable' using errcode = 'P0002';
  end if;

  return opencharter_private.equity_proposal_review_contents(proposal) || jsonb_build_object(
    'actor_id', actor, 'membership_id', p_membership_id, 'membership_updated_at', p_membership_updated_at
  );
end;
$$;

-- An exact historical receipt can resolve an ambiguous decision write after the
-- proposal's original grant or ledger revision has ceased to be current.
create function public.read_equity_decision_status(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_expected_revision bigint, p_review_sha256 text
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
  result jsonb;
begin
  perform opencharter_private.require_equity_read_admin(p_company_id, actor, p_membership_id, p_membership_updated_at);
  perform opencharter_private.check_equity_read_target(p_request_id, p_expected_revision, p_review_sha256);
  select opencharter_private.equity_decision_read_receipt(p, d) into result
  from public.equity_proposals as p
  join public.equity_decisions as d
    on d.company_id = p.company_id and d.request_id = p.id and d.review_sha256 = p.review_sha256
  where p.company_id = p_company_id and p.id = p_request_id
    and p.expected_revision = p_expected_revision and p.review_sha256 = decode(p_review_sha256, 'hex')
    and d.decided_by = actor and d.decider_membership_id = p_membership_id
    and d.decider_membership_updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity decision status unavailable' using errcode = 'P0002';
  end if;

  return result;
end;
$$;

create function public.read_approved_equity_proposal(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_decision_id uuid, p_expected_revision bigint, p_review_sha256 text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  proposal public.equity_proposals;
  approval public.equity_decisions;
begin
  perform opencharter_private.require_equity_read_admin(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at
  );
  perform opencharter_private.check_equity_read_target(p_request_id, p_expected_revision, p_review_sha256);
  if p_decision_id is null then
    raise exception 'Invalid Equity read' using errcode = '22023';
  end if;

  select d.* into approval
  from public.equity_decisions as d
  where d.company_id = p_company_id and d.id = p_decision_id and d.request_id = p_request_id
    and d.review_sha256 = decode(p_review_sha256, 'hex') and d.decision = 'approve'
    and d.decided_by = p_actor_id and d.decider_membership_id = p_membership_id
    and d.decider_membership_updated_at = p_membership_updated_at;
  if not found then
    raise exception 'Equity execution input unavailable' using errcode = 'P0002';
  end if;

  select p.* into proposal
  from public.equity_proposals as p
  where p.company_id = p_company_id and p.id = p_request_id and p.review_sha256 = approval.review_sha256
    and p.expected_revision = p_expected_revision
    and p_expected_revision = opencharter_private.equity_read_head(p_company_id)
    and not exists (
      select 1 from public.equity_postings as posted
      where posted.company_id = p_company_id and (posted.request_id = p_request_id or posted.approval_id = p_decision_id)
    );
  if not found or not opencharter_private.equity_proposal_available(proposal) then
    raise exception 'Equity execution input unavailable' using errcode = 'P0002';
  end if;

  return opencharter_private.equity_proposal_review_contents(proposal)
    || jsonb_build_object('approval', opencharter_private.equity_decision_read_receipt(proposal, approval));
end;
$$;

revoke all on function
  opencharter_private.equity_review_actor(),
  opencharter_private.require_equity_read_admin(uuid, uuid, uuid, timestamptz),
  opencharter_private.check_equity_read_target(uuid, bigint, text),
  opencharter_private.equity_read_head(uuid),
  opencharter_private.equity_proposal_available(public.equity_proposals),
  opencharter_private.equity_proposal_review_summary(public.equity_proposals),
  opencharter_private.equity_proposal_review_contents(public.equity_proposals),
  opencharter_private.equity_decision_read_receipt(public.equity_proposals, public.equity_decisions),
  public.list_pending_equity_proposals(uuid, uuid, timestamptz, bigint, integer, timestamptz, uuid),
  public.read_pending_equity_proposal(uuid, uuid, timestamptz, uuid, bigint, text),
  public.read_equity_decision_status(uuid, uuid, timestamptz, uuid, bigint, text),
  public.read_approved_equity_proposal(uuid, uuid, uuid, timestamptz, uuid, uuid, bigint, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.list_pending_equity_proposals(uuid, uuid, timestamptz, bigint, integer, timestamptz, uuid),
  public.read_pending_equity_proposal(uuid, uuid, timestamptz, uuid, bigint, text),
  public.read_equity_decision_status(uuid, uuid, timestamptz, uuid, bigint, text)
to authenticated;

grant execute on function
  public.read_approved_equity_proposal(uuid, uuid, uuid, timestamptz, uuid, uuid, bigint, text)
to service_role;
