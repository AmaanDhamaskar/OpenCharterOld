-- The challenge and its invitation already pin the exact immutable recipient scope.
create table opencharter_private.signing_guest_sessions (
  company_id uuid not null,
  id uuid not null,
  challenge_id uuid not null,
  verifier text collate "C" not null,
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  primary key (company_id, id),
  constraint signing_guest_sessions_challenge_key unique (company_id, challenge_id),
  constraint signing_guest_sessions_verifier_key unique (verifier),
  constraint signing_guest_sessions_challenge_fkey
    foreign key (company_id, challenge_id)
    references opencharter_private.signing_guest_challenges (company_id, id),
  -- A 32-byte unpadded Base64url value has two zero pad bits in its last character.
  constraint signing_guest_sessions_verifier_encoding check (
    verifier ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
  ),
  constraint signing_guest_sessions_expiry check (
    isfinite(expires_at) and issued_at < expires_at
    and expires_at <= issued_at + interval '15 minutes'
    and expires_at = date_trunc('milliseconds', expires_at)
    and extract(epoch from expires_at) * 1000 between 0 and 9007199254740991
  ),
  constraint signing_guest_sessions_revocation check (revoked_at is null or revoked_at >= issued_at)
);

alter table opencharter_private.signing_guest_sessions enable row level security;
revoke all on opencharter_private.signing_guest_sessions from public, anon, authenticated, service_role;

create policy signing_guest_sessions_read on opencharter_private.signing_guest_sessions for select using (false);
create policy signing_guest_sessions_create on opencharter_private.signing_guest_sessions for insert with check (false);
create policy signing_guest_sessions_change on opencharter_private.signing_guest_sessions
  for update using (false) with check (false);
create policy signing_guest_sessions_remove on opencharter_private.signing_guest_sessions for delete using (false);

create function opencharter_private.guard_signing_guest_session()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if num_nonnulls(new.issued_at, new.revoked_at) <> 0 then
      raise exception 'Signing guest session must start unrevoked with database issuance' using errcode = '23514';
    end if;
    new.issued_at := clock_timestamp();
    return new;
  end if;

  if (new.company_id, new.id, new.challenge_id, new.verifier, new.issued_at, new.expires_at)
    is distinct from (old.company_id, old.id, old.challenge_id, old.verifier, old.issued_at, old.expires_at) then
    raise exception 'Signing guest session identity is immutable' using errcode = '23514';
  end if;

  if new.revoked_at is distinct from old.revoked_at
    and (old.revoked_at is not null or new.revoked_at > clock_timestamp()) then
    raise exception 'Invalid signing guest session revocation' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Run after INSERT RLS. Lock the invitation before the challenge, as on invalidation.
create function opencharter_private.check_signing_guest_session_challenge()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  invitation record;
  challenge record;
  checked_at timestamptz;
begin
  select i.consumed_at, i.superseded_at, i.revoked_at into invitation
  from opencharter_private.signing_guest_challenges c
  join opencharter_private.signing_guest_invitations i
    on (i.company_id, i.verifier) = (c.company_id, c.invitation_verifier)
  where c.company_id = new.company_id and c.id = new.challenge_id
  for share of i;

  if not found then
    raise exception 'Signing guest session challenge is unavailable'
      using errcode = '23503', constraint = 'signing_guest_sessions_challenge_fkey';
  end if;

  if invitation.consumed_at is null or invitation.consumed_at > new.issued_at
    or invitation.superseded_at is not null or invitation.revoked_at is not null then
    raise exception 'Signing guest session requires an eligible invitation' using errcode = '23514';
  end if;

  select consumed_at, revoked_at, expires_at into strict challenge
  from opencharter_private.signing_guest_challenges
  where company_id = new.company_id and id = new.challenge_id
  for share;

  checked_at := clock_timestamp();
  if challenge.consumed_at is null or challenge.consumed_at > new.issued_at
    or challenge.revoked_at is not null or checked_at >= challenge.expires_at then
    raise exception 'Signing guest session requires a current successful challenge' using errcode = '23514';
  end if;
  if checked_at >= new.expires_at then
    raise exception 'Signing guest session expired before issuance' using errcode = '23514';
  end if;
  return null;
end;
$$;

revoke all on function opencharter_private.guard_signing_guest_session()
  from public, anon, authenticated, service_role;
revoke all on function opencharter_private.check_signing_guest_session_challenge()
  from public, anon, authenticated, service_role;

create trigger signing_guest_sessions_guard before insert or update
  on opencharter_private.signing_guest_sessions
  for each row execute function opencharter_private.guard_signing_guest_session();
create trigger signing_guest_sessions_check_challenge after insert
  on opencharter_private.signing_guest_sessions
  for each row execute function opencharter_private.check_signing_guest_session_challenge();
create trigger signing_guest_sessions_keep_history before delete
  on opencharter_private.signing_guest_sessions
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_guest_sessions_keep_history_on_truncate before truncate
  on opencharter_private.signing_guest_sessions
  for each statement execute function opencharter_private.reject_history_mutation();
