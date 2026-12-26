-- The stable envelope carries the purpose and access mode for every review.
create table opencharter_private.signing_envelopes (
  company_id uuid not null references public.companies (id),
  id uuid not null default gen_random_uuid(),
  purpose text collate "C" not null check (purpose in ('signing', 'secure-send')),
  mode text collate "C" not null check (mode in ('standard', 'sealed')),
  state text collate "C" not null default 'draft' check (
    state in ('draft', 'reviewed', 'sent', 'completed', 'declined', 'revoked', 'expired')
    and (purpose = 'signing' or state <> 'declined')
  ),
  current_review_revision_id uuid,
  current_review_revision_number integer,
  key_version bigint check (key_version between 1 and 9007199254740991),
  wrapped_envelope_key jsonb,
  -- The existing company key is unique by tenant. Only standard envelopes use it.
  standard_key_company_id uuid generated always as (
    case when mode = 'standard' then company_id end
  ) stored references public.company_keys (company_id),
  created_at timestamptz not null default statement_timestamp() check (isfinite(created_at)),
  updated_at timestamptz not null default statement_timestamp() check (isfinite(updated_at)),
  primary key (company_id, id),
  unique (company_id, id, mode),
  constraint signing_envelopes_review_state check (
    (state = 'draft' and current_review_revision_id is null and current_review_revision_number is null)
    or
    (state <> 'draft' and current_review_revision_id is not null and current_review_revision_number is not null)
  ),
  constraint signing_envelopes_key_mode check (
    (mode = 'standard' and key_version is not null and wrapped_envelope_key is not null
      and octet_length(wrapped_envelope_key ->> 'ciphertext') = 43
      -- Reuse the canonical version-1 payload shape and Base64url validator.
      and opencharter_private.valid_agent_envelope(wrapped_envelope_key))
    or
    (mode = 'sealed' and key_version is null and wrapped_envelope_key is null)
  )
);

create table opencharter_private.signing_envelope_reviews (
  company_id uuid not null,
  envelope_id uuid not null,
  id uuid not null default gen_random_uuid() check (id <> envelope_id),
  revision_number integer not null check (revision_number > 0),
  mode text collate "C" not null,
  review_commitment bytea not null check (octet_length(review_commitment) = 32),
  sealed_key_parameters jsonb,
  created_at timestamptz not null default statement_timestamp() check (isfinite(created_at)),
  primary key (company_id, envelope_id, id),
  unique (company_id, envelope_id, revision_number),
  unique (company_id, envelope_id, id, revision_number),
  foreign key (company_id, envelope_id, mode)
    references opencharter_private.signing_envelopes (company_id, id, mode),
  constraint signing_envelope_reviews_key_mode check (
    (mode = 'standard' and sealed_key_parameters is null)
    or
    (mode = 'sealed' and case when jsonb_typeof(sealed_key_parameters) = 'object' then
      sealed_key_parameters - array['version', 'iterations', 'salt'] = '{}'::jsonb
      and sealed_key_parameters -> 'version' is not distinct from '1'::jsonb
      and sealed_key_parameters -> 'iterations' is not distinct from '600000'::jsonb
      and jsonb_typeof(sealed_key_parameters -> 'salt') is not distinct from 'string'
      and (sealed_key_parameters ->> 'salt') collate "C" ~ '^[0-9a-f]{32}$'
    else false end)
  )
);

alter table opencharter_private.signing_envelopes
  add constraint signing_envelopes_current_review_fkey
  foreign key (company_id, id, current_review_revision_id, current_review_revision_number)
  references opencharter_private.signing_envelope_reviews (company_id, envelope_id, id, revision_number);

alter table opencharter_private.signing_envelopes enable row level security;
alter table opencharter_private.signing_envelope_reviews enable row level security;

-- Strip privileges even when the migration owner's default ACL grants them.
revoke all on opencharter_private.signing_envelopes, opencharter_private.signing_envelope_reviews
  from public, anon, authenticated, service_role;

create policy signing_envelopes_read on opencharter_private.signing_envelopes for select using (false);
create policy signing_envelopes_create on opencharter_private.signing_envelopes for insert with check (false);
create policy signing_envelopes_change on opencharter_private.signing_envelopes
  for update using (false) with check (false);
create policy signing_envelopes_remove on opencharter_private.signing_envelopes for delete using (false);

create policy signing_envelope_reviews_read on opencharter_private.signing_envelope_reviews for select using (false);
create policy signing_envelope_reviews_create on opencharter_private.signing_envelope_reviews for insert with check (false);
create policy signing_envelope_reviews_change on opencharter_private.signing_envelope_reviews
  for update using (false) with check (false);
create policy signing_envelope_reviews_remove on opencharter_private.signing_envelope_reviews for delete using (false);

create function opencharter_private.keep_signing_envelope_identity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.company_id, new.id, new.purpose, new.mode, new.key_version, new.wrapped_envelope_key, new.created_at)
    is distinct from
    (old.company_id, old.id, old.purpose, old.mode, old.key_version, old.wrapped_envelope_key, old.created_at) then
    raise exception 'Signing envelope identity and key are immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function opencharter_private.keep_signing_envelope_identity()
  from public, anon, authenticated, service_role;

create trigger signing_envelopes_keep_identity before update on opencharter_private.signing_envelopes
  for each row execute function opencharter_private.keep_signing_envelope_identity();
create trigger signing_envelopes_touch_updated_at before update on opencharter_private.signing_envelopes
  for each row execute function opencharter_private.touch_updated_at();
create trigger signing_envelopes_keep_history before delete on opencharter_private.signing_envelopes
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_envelopes_keep_history_on_truncate before truncate on opencharter_private.signing_envelopes
  for each statement execute function opencharter_private.reject_history_mutation();

create trigger signing_envelope_reviews_keep_history before update or delete on opencharter_private.signing_envelope_reviews
  for each row execute function opencharter_private.reject_history_mutation();
create trigger signing_envelope_reviews_keep_history_on_truncate before truncate
  on opencharter_private.signing_envelope_reviews
  for each statement execute function opencharter_private.reject_history_mutation();
