-- Keep the exact proposed effect and its provenance through grant changes,
-- subsequent obligation revisions and new versions of the evidence document.
create table opencharter_private.agent_actions (
  company_id uuid not null,
  id uuid not null default gen_random_uuid(),
  run_id uuid not null,
  request_id uuid not null,
  actor_id uuid not null,
  membership_id uuid not null,
  membership_updated_at timestamptz not null check (isfinite(membership_updated_at)),
  effect text not null default 'close_obligation' check (effect = 'close_obligation'),
  obligation_id uuid not null,
  obligation_revision integer not null check (obligation_revision > 0),
  evidence_document_id uuid not null,
  evidence_document_version_id uuid not null,
  proposed_at timestamptz not null check (isfinite(proposed_at)),
  expires_at timestamptz not null check (
    isfinite(expires_at) and expires_at = proposed_at + interval '24 hours'
  ),
  primary key (company_id, id),
  constraint agent_actions_request_key unique (company_id, actor_id, request_id),
  foreign key (company_id, run_id) references opencharter_private.agent_runs (company_id, id),
  foreign key (company_id, membership_id)
    references opencharter_private.used_membership_ids (company_id, id),
  foreign key (company_id, evidence_document_id) references public.documents (company_id, id),
  foreign key (company_id, evidence_document_version_id)
    references public.document_versions (company_id, id)
);

alter table opencharter_private.agent_actions enable row level security;
revoke all on opencharter_private.agent_actions from public, anon, authenticated, service_role;

create policy agent_actions_read on opencharter_private.agent_actions for select using (false);
create policy agent_actions_create on opencharter_private.agent_actions for insert with check (false);
create policy agent_actions_change on opencharter_private.agent_actions
  for update using (false) with check (false);
create policy agent_actions_remove on opencharter_private.agent_actions for delete using (false);

create trigger agent_actions_keep_history before update or delete on opencharter_private.agent_actions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger agent_actions_keep_history_on_truncate before truncate on opencharter_private.agent_actions
  for each statement execute function opencharter_private.reject_history_mutation();

-- The trusted caller supplies the verified user's deliberate T02 selection.
-- This entry point accepts neither model suggestions nor a command payload.
create function public.propose_obligation_closure(
  p_company_id uuid, p_actor_id uuid, p_membership_id uuid, p_membership_updated_at timestamptz,
  p_run_id uuid, p_verified_claims jsonb, p_request_id uuid, p_obligation_id uuid,
  p_obligation_revision integer, p_evidence_document_id uuid, p_evidence_document_version_id uuid
)
returns table (
  company_id uuid, action_id uuid, run_id uuid, actor_id uuid, membership_id uuid,
  membership_updated_at timestamptz, effect text, obligation_id uuid, obligation_revision integer,
  evidence_document_id uuid, evidence_document_version_id uuid, proposed_at timestamptz,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  target public.obligations;
  evidence_document uuid;
  evidence_version uuid;
  saved opencharter_private.agent_actions;
  recorded_at timestamptz;
begin
  -- Reuse the interactive append check to lock company, grant, session and
  -- run in the established order and verify the run is queued or running.
  perform opencharter_private.require_agent_history_run(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, 'compliance',
    'compliance_close', p_run_id, p_verified_claims, true
  );
  if p_request_id is null or p_obligation_id is null or p_obligation_revision is null
    or p_obligation_revision <= 0 or p_evidence_document_id is null
    or p_evidence_document_version_id is null then
    raise exception 'Invalid closure proposal selection' using errcode = '22023';
  end if;

  -- The obligation's own history guard retains the checked row. Keep its
  -- existing deletion and truncation guards authoritative for retention.
  target := opencharter_private.lock_open_obligation(
    p_company_id, p_obligation_id, p_obligation_revision
  );
  if target.source_type <> 'manual' then
    raise exception 'Open manual obligation unavailable' using errcode = 'P0002';
  end if;

  -- The vault keeps scope and privilege immutable and versions append-only.
  select v.document_id, v.id into evidence_document, evidence_version
  from public.documents as d
  join public.document_versions as v on v.company_id = d.company_id and v.document_id = d.id
  where d.company_id = p_company_id and d.id = p_evidence_document_id
    and v.id = p_evidence_document_version_id and d.workspace_scope = 'compliance' and not d.privileged
  for key share of d, v;
  if not found then
    raise exception 'Compliance evidence version unavailable' using errcode = 'P0002';
  end if;

  recorded_at := clock_timestamp();
  insert into opencharter_private.agent_actions (
    company_id, run_id, request_id, actor_id, membership_id, membership_updated_at,
    obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
    proposed_at, expires_at
  ) values (
    p_company_id, p_run_id, p_request_id, p_actor_id, p_membership_id, p_membership_updated_at,
    target.id, target.revision, evidence_document, evidence_version,
    recorded_at, recorded_at + interval '24 hours'
  )
  on conflict on constraint agent_actions_request_key do nothing
  returning * into saved;

  if not found then
    -- A different run can wait on the same actor's request ID. Read the
    -- committed winner in a new snapshot and require the same full binding.
    select a.* into strict saved from opencharter_private.agent_actions as a
    where a.company_id = p_company_id and a.actor_id = p_actor_id and a.request_id = p_request_id;
    if (saved.run_id, saved.membership_id, saved.membership_updated_at,
        saved.obligation_id, saved.obligation_revision, saved.evidence_document_id,
        saved.evidence_document_version_id)
      is distinct from (p_run_id, p_membership_id, p_membership_updated_at,
        target.id, target.revision, evidence_document, evidence_version) then
      raise exception 'Conflicting closure proposal request' using errcode = '23505';
    end if;
  end if;

  -- Obligation, evidence and request locks can wait long enough for expiry.
  perform opencharter_private.require_interactive_agent_grant_from_claims(
    p_company_id, p_actor_id, p_membership_id, p_membership_updated_at, 'compliance',
    'compliance_close', p_verified_claims, false
  );
  if saved.expires_at <= clock_timestamp() then
    raise exception 'Closure proposal expired' using errcode = '42501';
  end if;

  return query select saved.company_id, saved.id, saved.run_id, saved.actor_id, saved.membership_id,
    saved.membership_updated_at, saved.effect, saved.obligation_id, saved.obligation_revision,
    saved.evidence_document_id, saved.evidence_document_version_id, saved.proposed_at, saved.expires_at;
end;
$$;

revoke all on function public.propose_obligation_closure(
  uuid, uuid, uuid, timestamptz, uuid, jsonb, uuid, uuid, integer, uuid, uuid
) from public, anon, authenticated, service_role;

grant execute on function public.propose_obligation_closure(
  uuid, uuid, uuid, timestamptz, uuid, jsonb, uuid, uuid, integer, uuid, uuid
) to service_role;
