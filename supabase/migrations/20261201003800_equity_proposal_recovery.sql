-- Recover the original proposer's minimal receipt, even after it leaves review.
create function public.read_equity_proposal_status(
  p_company_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_submission_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  claims jsonb := auth.jwt();
  actor uuid;
  receipt jsonb;
begin
  if (claims -> 'role') is distinct from '"authenticated"'::jsonb
    or (claims -> 'is_anonymous') is distinct from 'false'::jsonb
    or not coalesce((claims ->> 'sub') collate "C" ~
      '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$', false) then
    raise exception 'Equity proposal status authority unavailable' using errcode = '42501';
  end if;
  actor := auth.uid();
  perform public.read_equity_workspace_grant(
    p_company_id, actor, p_membership_id, p_membership_updated_at
  );
  if p_submission_id is null then
    raise exception 'Invalid Equity proposal status input' using errcode = '22023';
  end if;

  -- The stable authority and history reads share one statement snapshot.
  -- Bind the historical grant separately from the current workspace check.
  select jsonb_build_object(
    'company_id', p.company_id, 'submission_id', p.submission_id,
    'request_id', p.id, 'intent', p.intent, 'expected_revision', p.expected_revision::text,
    'state', case
      when j.id is not null then 'posted'
      when d.decision = 'reject' then 'rejected'
      when d.decision = 'approve' then 'approved'
      when p.expected_revision = opencharter_private.equity_read_head(p_company_id) then 'recorded'
      else 'stale'
    end
  ) into receipt
  from public.equity_proposals as p
  join public.memberships as m
    on m.company_id = p.company_id and m.user_id = actor
    and opencharter_private.equity_proposal_grant_matches(
      m, p.proposer_membership_id, p.proposer_membership_updated_at
    )
  left join public.equity_decisions as d
    on d.company_id = p.company_id and d.request_id = p.id
  left join public.equity_postings as j
    on j.company_id = p.company_id and (j.request_id = p.id or j.approval_id = d.id)
  where p.company_id = p_company_id and p.submission_id = p_submission_id
    and p.proposed_by = actor and m.id = p_membership_id and m.updated_at = p_membership_updated_at
    and (d.id is null or d.review_sha256 = p.review_sha256)
    and (j.id is null or (
      d.id is not null and d.decision = 'approve'
      and j.request_id = p.id and j.approval_id = d.id
      and j.approved_by = d.decided_by and j.approved_at = d.decided_at
      and j.proposed_by = p.proposed_by and j.proposed_at = p.proposed_at
      and j.intent = p.intent and j.batch_size = p.batch_size and j.batch_sha256 = p.batch_sha256
      and j.ledger_revision = p.expected_revision + 1
    ));

  return receipt;
end;
$$;

revoke all on function public.read_equity_proposal_status(uuid, uuid, timestamptz, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.read_equity_proposal_status(uuid, uuid, timestamptz, uuid)
to authenticated;
