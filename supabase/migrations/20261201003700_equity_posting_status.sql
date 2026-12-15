-- Match only an already committed posting belonging to the original approver.
create function public.read_equity_posting_status(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_request_id uuid, p_decision_id uuid, p_expected_revision bigint, p_intent text,
  p_review_sha256 text, p_batch_sha256 text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  actor uuid;
  exact_grant jsonb;
  receipt jsonb;
begin
  -- Reject incomplete and malformed claims before resolving the authenticated UUID.
  if (auth.jwt() -> 'role') is distinct from '"authenticated"'::jsonb
    or (auth.jwt() -> 'is_anonymous') is distinct from 'false'::jsonb
    or not coalesce((auth.jwt() ->> 'sub') collate "C" ~
      '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false) then
    raise exception 'Equity posting status authority unavailable' using errcode = '42501';
  end if;
  actor := auth.uid();
  exact_grant := public.read_equity_workspace_grant(
    p_company_id, actor, p_membership_id, p_membership_updated_at
  );
  if exact_grant ->> 'role' is distinct from 'admin' then
    raise exception 'Equity posting status authority unavailable' using errcode = '42501';
  end if;

  perform opencharter_private.check_equity_read_target(p_request_id, p_expected_revision, p_review_sha256);
  if p_decision_id is null or p_intent is null or p_intent collate "C" not in ('post_native', 'import_ocf')
    or p_batch_sha256 is null or octet_length(p_batch_sha256) <> 64
    or p_batch_sha256 collate "C" !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid Equity posting status input' using errcode = '22023';
  end if;

  -- Stable reads share the authority check's snapshot. The ledger head and
  -- current proposer grant are irrelevant to an already committed posting.
  select jsonb_build_object(
    'company_id', j.company_id, 'actor_id', d.decided_by, 'membership_id', d.decider_membership_id,
    'membership_updated_at', d.decider_membership_updated_at, 'intent', p.intent,
    'expected_revision', p.expected_revision::text, 'request_id', p.id, 'decision_id', d.id,
    'review_sha256', encode(p.review_sha256, 'hex'), 'batch_sha256', encode(p.batch_sha256, 'hex'),
    'posting_id', j.id, 'ledger_revision', j.ledger_revision::text, 'posted_at', j.posted_at
  ) into receipt
  from public.equity_postings as j
  join public.equity_decisions as d
    on d.company_id = j.company_id and d.request_id = j.request_id and d.id = j.approval_id
    and d.decided_by = j.approved_by and d.decided_at = j.approved_at
  join public.equity_proposals as p
    on p.company_id = j.company_id and p.id = j.request_id and p.review_sha256 = d.review_sha256
    and p.proposed_by = j.proposed_by and p.proposed_at = j.proposed_at
    and p.intent = j.intent and p.batch_size = j.batch_size and p.batch_sha256 = j.batch_sha256
    and j.ledger_revision = p.expected_revision + 1
  where j.company_id = p_company_id and j.request_id = p_request_id and j.approval_id = p_decision_id
    and d.decision = 'approve' and d.decided_by = actor
    and d.decider_membership_id = p_membership_id and d.decider_membership_updated_at = p_membership_updated_at
    and p.expected_revision = p_expected_revision and p.intent = p_intent collate "C"
    and p.review_sha256 = decode(p_review_sha256, 'hex') and p.batch_sha256 = decode(p_batch_sha256, 'hex');
  return receipt;
end;
$$;

revoke all on function public.read_equity_posting_status(
  uuid, uuid, timestamptz, uuid, uuid, bigint, text, text, text
) from public, anon, authenticated, service_role;
grant execute on function public.read_equity_posting_status(
  uuid, uuid, timestamptz, uuid, uuid, bigint, text, text, text
) to authenticated;
