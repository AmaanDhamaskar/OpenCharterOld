-- Loaded only by scripts/db/seed.sh into its local database transaction.
create function pg_temp.seed_lumen_labs()
returns void
language plpgsql
set search_path = ''
as $seed$
declare
  demo_id constant uuid := '83b21d6a-448e-443a-b7cc-11f17d586ed7';
  demo_name constant text := 'Lumen Labs, Inc.';
  demo_domain constant text := 'lumen-labs.opencharter.test';
  demo_source constant jsonb := '{"fixture":"lumen-labs","version":1}';
  guest_invitation_id uuid := gen_random_uuid();
  person record;
  person_id uuid;
  address text;
begin
  if current_setting('opencharter.local_demo_seed', true) is distinct from 'on' then
    raise exception 'Run the local demo seed through pnpm db:seed';
  end if;

  perform pg_advisory_xact_lock(1523679320, 9);

  -- The append-only audit entry is the ownership marker. Preserve any edits or
  -- revocations made after initialization and refuse to adopt an existing tenant.
  if exists (select 1 from public.companies where company_id = demo_id) then
    if exists (
      select 1 from public.audit_log
      where company_id = demo_id and resource_id = demo_id
        and resource_type = 'companies' and action = 'demo.seeded' and details = demo_source
    ) then
      return;
    end if;
    raise exception 'The demo company ID is already in use' using errcode = 'OC901';
  end if;

  -- Keep the case-insensitive namespace checks valid until the inserts commit.
  lock table auth.users, auth.identities, public.companies in share row exclusive mode;
  if exists (select 1 from public.companies where lower(btrim(name)) = lower(demo_name)) then
    raise exception 'The demo company name is already in use' using errcode = 'OC902';
  end if;
  if exists (
    select 1 from auth.users
    where split_part(lower(email), '@', 2) = demo_domain
      or split_part(lower(email_change), '@', 2) = demo_domain
  ) or exists (
    select 1 from auth.identities where split_part(lower(email), '@', 2) = demo_domain
  ) then
    raise exception 'The demo email namespace is already in use' using errcode = 'OC903';
  end if;

  insert into public.companies (id, name)
  values (demo_id, demo_name);

  for person in
    select * from (values
      ('admin', array['record', 'equity', 'legal', 'compliance', 'governance', 'fundraising']),
      ('member', array['record', 'legal']),
      ('counsel', array['legal', 'governance', 'equity']),
      ('finance', array['compliance', 'equity']),
      ('advisor', array['fundraising'])
    ) as people(role, scopes)
  loop
    person_id := gen_random_uuid();
    address := person.role || '@' || demo_domain;

    -- Local GoTrue email identities can request magic links through Mailpit.
    -- Keep password and all login credentials absent at bootstrap.
    insert into auth.users (
      instance_id, id, aud, role, email, email_confirmed_at, confirmation_token,
      recovery_token, email_change_token_new, email_change, raw_app_meta_data,
      raw_user_meta_data, created_at, updated_at
    )
    values (
      '00000000-0000-0000-0000-000000000000', person_id, 'authenticated', 'authenticated',
      address, now(), '', '', '', '', '{"provider":"email","providers":["email"]}', '{}', now(), now()
    );

    insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
    values (
      person_id::text, person_id,
      jsonb_build_object('sub', person_id, 'email', address, 'email_verified', true),
      'email', now(), now()
    );

    insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (demo_id, person_id, person.role, person.scopes);
  end loop;

  -- Reserve one guest preview fixture. This invitation is revoked from creation
  -- and its random token preimage is discarded, so the fixture grants no access.
  insert into public.invitations (id, company_id, email, role, token_hash, expires_at, revoked_at)
  values (
    guest_invitation_id, demo_id, 'guest@' || demo_domain, 'guest',
    encode(extensions.digest(extensions.gen_random_bytes(32), 'sha256'), 'hex'),
    now() + interval '1 day', now()
  );

  insert into public.events (company_id, kind, workspace_scope, privileged, payload)
  select demo_id, 'demo.workspace', scope, false, jsonb_build_object('title', title)
  from (values
    ('record', 'Company profile'),
    ('equity', 'Equity overview'),
    ('legal', 'Contract review queue'),
    ('compliance', 'Filing tracker'),
    ('governance', 'Board meeting overview'),
    ('fundraising', 'Fundraising materials')
  ) as workspaces(scope, title);

  insert into public.events (company_id, kind, workspace_scope, privileged, payload)
  values
    (demo_id, 'demo.privileged', 'legal', true, '{"title":"Counsel review note"}'),
    (demo_id, 'demo.guest_resource', 'fundraising', false,
      jsonb_build_object('title', 'Investor overview', 'invitation_id', guest_invitation_id));

  insert into public.audit_log (company_id, action, resource_type, resource_id, details)
  values (demo_id, 'demo.seeded', 'companies', demo_id, demo_source);
end;
$seed$;
