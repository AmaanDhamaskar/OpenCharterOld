-- An invitation already binds the exact recipient scope and credential versions.
create table opencharter_private.signing_guest_challenges (
  company_id uuid not null,
  id uuid not null,
  invitation_verifier text collate "C" not null,
  verifier text collate "C" not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  failed_attempts smallint not null default 0,
  consumed_at timestamptz,
  revoked_at timestamptz,
  primary key (company_id, id),
  constraint signing_guest_challenges_verifier_key unique (verifier),
  constraint signing_guest_challenges_invitation_fkey
    foreign key (company_id, invitation_verifier)
    references opencharter_private.signing_guest_invitations (company_id, verifier),
  -- A 32-byte unpadded Base64url value has two zero pad bits in its last character.
  constraint signing_guest_challenges_verifier_encoding check (
    verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
  ),
  constraint signing_guest_challenges_expiry check (
    isfinite(expires_at) and issued_at < expires_at
    and expires_at <= issued_at + interval '10 minutes'
    and expires_at = date_trunc('milliseconds', expires_at)
    and extract(epoch from expires_at) * 1000 between 0 and 9007199254740991
  ),
  constraint signing_guest_challenges_attempts check (failed_attempts between 0 and 5),
  constraint signing_guest_challenges_consumption check (
    consumed_at is null or (failed_attempts < 5 and consumed_at >= issued_at and consumed_at < expires_at)
  ),
  constraint signing_guest_challenges_revocation check (
    revoked_at is null or revoked_at >= coalesce(consumed_at, issued_at)
  )
);

create index signing_guest_challenges_invitation_idx
  on opencharter_private.signing_guest_challenges (company_id, invitation_verifier);

-- Even an expired or exhausted row occupies the open slot until explicitly revoked.
create unique index signing_guest_challenges_open_key
  on opencharter_private.signing_guest_challenges (company_id, invitation_verifier)
  where consumed_at is null and revoked_at is null;

alter table opencharter_private.signing_guest_challenges enable row level security;
revoke all on opencharter_private.signing_guest_challenges from public, anon, authenticated, service_role;

create policy signing_guest_challenges_read on opencharter_private.signing_guest_challenges for select using (false);
create policy signing_guest_challenges_create on opencharter_private.signing_guest_challenges for insert with check (false);
create policy signing_guest_challenges_change on opencharter_private.signing_guest_challenges
  for update using (false) with check (false);
create policy signing_guest_challenges_remove on opencharter_private.signing_guest_challenges for delete using (false);

create function opencharter_private.guard_signing_guest_challenge()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  checked_at timestamptz;
  attempts_changed boolean;
  consumed_changed boolean;
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.issued_at, new.consumed_at, new.revoked_at) <> 0 or new.failed_attempts <> 0 then
      raise exception 'Signing guest challenge must start unused' using errcode = '23514';
    end if;
    new.issued_at := clock_timestamp();
    return new;
  end if;

  if (new.company_id, new.id, new.invitation_verifier, new.verifier, new.issued_at, new.expires_at)
    is distinct from (old.company_id, old.id, old.invitation_verifier, old.verifier, old.issued_at, old.expires_at) then
    raise exception 'Signing guest challenge identity is immutable' using errcode = '23514';
  end if;

  checked_at := clock_timestamp();
  attempts_changed := new.failed_attempts is distinct from old.failed_attempts;
  consumed_changed := new.consumed_at is distinct from old.consumed_at;
  if (attempts_changed or consumed_changed) and (
    old.consumed_at is not null or old.revoked_at is not null or new.revoked_at is not null
    or old.failed_attempts = 5 or checked_at >= old.expires_at
    or (attempts_changed and (consumed_changed or new.failed_attempts is distinct from old.failed_attempts + 1))
    or new.consumed_at > checked_at
  ) then
    raise exception 'Invalid signing guest challenge verification transition' using errcode = '23514';
  end if;

  if new.revoked_at is distinct from old.revoked_at
    and (old.revoked_at is not null or new.revoked_at > checked_at) then
    raise exception 'Invalid signing guest challenge revocation' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Check parent state after INSERT RLS, under the same invitation lock used for invalidation.
create function opencharter_private.check_signing_guest_challenge_invitation()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  invitation record;
begin
  select consumed_at, superseded_at, revoked_at into invitation
  from opencharter_private.signing_guest_invitations
  where company_id = new.company_id and verifier = new.invitation_verifier
  for share;

  -- The foreign key handles missing invitations.
  if found and (
    invitation.consumed_at is null or invitation.consumed_at > new.issued_at
    or invitation.superseded_at is not null or invitation.revoked_at is not null
  ) then
    raise exception 'Signing guest challenge requires a redeemed invitation' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function opencharter_private.guard_signing_guest_challenge()
  from public, anon, authenticated, service_role;

revoke all on function opencharter_private.check_signing_guest_challenge_invitation()
  from public, anon, authenticated, service_role;

create trigger signing_guest_challenges_guard before insert or update
  on opencharter_private.signing_guest_challenges
  for each row execute function opencharter_private.guard_signing_guest_challenge();
create trigger signing_guest_challenges_check_invitation after insert
  on opencharter_private.signing_guest_challenges
  for each row execute function opencharter_private.check_signing_guest_challenge_invitation();
create trigger signing_guest_challenges_keep_history before delete
  on opencharter_private.signing_guest_challenges
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_challenges_keep_history_on_truncate before truncate
  on opencharter_private.signing_guest_challenges
  for each statement execute function opencharter_private.reject_history_mutation();
