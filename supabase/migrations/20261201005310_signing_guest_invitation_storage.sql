-- The recipient is already pinned to its immutable review and stable envelope.
alter table opencharter_private.signing_envelope_recipients
  add constraint signing_recipients_invitation_context_key
  unique (company_id, envelope_id, review_revision_id, assignment_id, purpose, mode, role);

create table opencharter_private.signing_guest_invitations (
  company_id uuid not null,
  envelope_id uuid not null,
  review_revision_id uuid not null,
  assignment_id uuid not null,
  envelope_purpose text collate "C" not null,
  mode text collate "C" not null,
  recipient_role text collate "C" not null,
  purpose text collate "C" not null,
  attempt_id uuid,
  verifier text collate "C" not null,
  format_version smallint not null default 1 check (format_version = 1),
  key_version bigint not null check (key_version between 1 and 9007199254740991),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  superseded_at timestamptz,
  revoked_at timestamptz,
  primary key (company_id, verifier),
  constraint signing_guest_invitations_verifier_key unique (verifier),
  constraint signing_guest_invitations_recipient_fkey
    foreign key (company_id, envelope_id, review_revision_id, assignment_id, envelope_purpose, mode, recipient_role)
    references opencharter_private.signing_envelope_recipients
      (company_id, envelope_id, review_revision_id, assignment_id, purpose, mode, role),
  constraint signing_guest_invitations_purpose check (
    (purpose = 'sign' and envelope_purpose = 'signing' and mode in ('standard', 'sealed')
      and recipient_role = 'signer' and attempt_id is null)
    or (purpose = 'view' and envelope_purpose = 'secure-send' and mode = 'standard'
      and recipient_role = 'viewer' and attempt_id is null)
    or (purpose = 'final-confirmation' and envelope_purpose = 'signing' and mode = 'sealed'
      and recipient_role = 'signer' and attempt_id is not null)
  ),
  -- A 32-byte unpadded Base64url value has two zero pad bits in its last character.
  constraint signing_guest_invitations_verifier_encoding check (verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  constraint signing_guest_invitations_expiry check (
    isfinite(expires_at) and issued_at < expires_at
    and expires_at = date_trunc('milliseconds', expires_at)
    and extract(epoch from expires_at) * 1000 between 0 and 9007199254740991
  ),
  constraint signing_guest_invitations_consumption check (
    consumed_at is null or (consumed_at >= issued_at and consumed_at < expires_at)
  ),
  constraint signing_guest_invitations_invalidation check (
    num_nonnulls(superseded_at, revoked_at) <= 1
    and (superseded_at is null or superseded_at >= coalesce(consumed_at, issued_at))
    and (revoked_at is null or revoked_at >= coalesce(consumed_at, issued_at))
  )
);

create index signing_guest_invitations_assignment_idx
  on opencharter_private.signing_guest_invitations (company_id, envelope_id, review_revision_id, assignment_id);

alter table opencharter_private.signing_guest_invitations enable row level security;
revoke all on opencharter_private.signing_guest_invitations from public, anon, authenticated, service_role;

create policy signing_guest_invitations_read on opencharter_private.signing_guest_invitations for select using (false);
create policy signing_guest_invitations_create on opencharter_private.signing_guest_invitations for insert with check (false);
create policy signing_guest_invitations_change on opencharter_private.signing_guest_invitations
  for update using (false) with check (false);
create policy signing_guest_invitations_remove on opencharter_private.signing_guest_invitations for delete using (false);

create function opencharter_private.guard_signing_guest_invitation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  checked_at timestamptz := clock_timestamp();
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.issued_at, new.consumed_at, new.superseded_at, new.revoked_at) <> 0 then
      raise exception 'Signing guest invitation must start unconsumed' using errcode = '23514';
    end if;
    new.issued_at := checked_at;
    return new;
  end if;

  if (new.company_id, new.envelope_id, new.review_revision_id, new.assignment_id, new.envelope_purpose,
      new.mode, new.recipient_role, new.purpose, new.attempt_id, new.verifier, new.format_version,
      new.key_version, new.issued_at, new.expires_at)
    is distinct from
    (old.company_id, old.envelope_id, old.review_revision_id, old.assignment_id, old.envelope_purpose,
      old.mode, old.recipient_role, old.purpose, old.attempt_id, old.verifier, old.format_version,
      old.key_version, old.issued_at, old.expires_at) then
    raise exception 'Signing guest invitation identity is immutable' using errcode = '23514';
  end if;

  if (new.consumed_at, new.superseded_at, new.revoked_at)
    is distinct from (old.consumed_at, old.superseded_at, old.revoked_at)
    and (
      old.superseded_at is not null or old.revoked_at is not null
      or (old.consumed_at is not null and new.consumed_at is distinct from old.consumed_at)
      or (new.consumed_at is distinct from old.consumed_at and (
        checked_at >= old.expires_at or new.superseded_at is not null or new.revoked_at is not null
      ))
      or new.consumed_at > checked_at or new.superseded_at > checked_at or new.revoked_at > checked_at
    ) then
    raise exception 'Invalid signing guest invitation transition' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function opencharter_private.guard_signing_guest_invitation()
  from public, anon, authenticated, service_role;

create trigger signing_guest_invitations_guard before insert or update
  on opencharter_private.signing_guest_invitations
  for each row execute function opencharter_private.guard_signing_guest_invitation();
create trigger signing_guest_invitations_keep_history before delete
  on opencharter_private.signing_guest_invitations
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_invitations_keep_history_on_truncate before truncate
  on opencharter_private.signing_guest_invitations
  for each statement execute function opencharter_private.reject_history_mutation();
