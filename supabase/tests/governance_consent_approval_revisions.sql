-- Roll back this fixture block independently of the surrounding suite.
create function pg_temp.assert_consent_revision(p_ok boolean, p_case text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Governance consent assertion failed: %', p_case;
  end if;
end;
$$;

create function pg_temp.deny_consent_revision(
  p_sql text, p_code text, p_case text, p_constraint text default null, p_message_prefix text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
  failure_message text;
begin
  execute p_sql;
  raise exception 'Governance consent unexpectedly accepted the operation' using errcode = 'OC404';
exception when others then
  get stacked diagnostics failed_constraint = constraint_name, failure_message = message_text;
  if sqlstate <> p_code
    or (p_constraint is not null and failed_constraint is distinct from p_constraint)
    or (p_message_prefix is not null and not starts_with(failure_message, p_message_prefix)) then
    raise exception 'Governance consent assertion failed: % (expected %, got %)', p_case, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.consent_revision_insert(p_row jsonb)
returns text language sql as $$
  select format(
    'insert into opencharter_private.governance_consent_approval_revisions
       (company_id, approval_id, subject_id, id, revision_number, predecessor_id, state,
        content_commitment, actor_id, actor_membership_id, actor_membership_updated_at, created_at)
     values (%L,%L,%L,%L,%L,%L,%L,decode(%L,''hex''),%L,%L,%L,%L)',
    p_row ->> 'company_id', p_row ->> 'approval_id', p_row ->> 'subject_id', p_row ->> 'id',
    p_row ->> 'revision_number', p_row ->> 'predecessor_id', p_row ->> 'state',
    p_row ->> 'content_commitment', p_row ->> 'actor_id', p_row ->> 'actor_membership_id',
    p_row ->> 'actor_membership_updated_at', p_row ->> 'created_at'
  );
$$;

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  next_actor uuid := gen_random_uuid();
  away_actor uuid := gen_random_uuid();
  caller uuid := gen_random_uuid();
  membership public.memberships;
  next_membership public.memberships;
  away_membership public.memberships;
  current_membership public.memberships;
  approval uuid := gen_random_uuid();
  subject uuid := gen_random_uuid();
  other_approval uuid := gen_random_uuid();
  other_subject uuid := gen_random_uuid();
  first_revision uuid := gen_random_uuid();
  second_revision uuid := gen_random_uuid();
  withdrawn_revision uuid := gen_random_uuid();
  renewed_revision uuid := gen_random_uuid();
  other_revision uuid := gen_random_uuid();
  away_revision uuid := gen_random_uuid();
  recorded timestamptz;
  first_commitment constant text := repeat('12', 32);
  second_commitment constant text := repeat('ab', 32);
  approval_table constant text := 'opencharter_private.governance_consent_approval_revisions';
  chain_check constant text := 'governance_consent_revision_chain';
  predecessor_fk constant text := 'governance_consent_revision_predecessor_fkey';
  commitment_check constant text := 'governance_consent_revision_commitment';
  grant_check constant text := 'governance_consent_current_admin';
  time_check constant text := 'governance_consent_revision_time';
  transition_check constant text := 'governance_consent_revision_transition';
  root jsonb;
  replacement jsonb;
  withdrawal jsonb;
  renewed jsonb;
  candidate jsonb;
  role_probe text;
  fixture record;
  rls_phase boolean;
  db_role text;
  app_role text;
  affected integer;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', clock_timestamp(), false
  from unnest(array[actor, next_actor, away_actor, caller]) as users(id);

  insert into public.companies (id, name)
  values (home, 'Fictional Consent Company'), (away, 'Fictional Separate Consent Company');
  insert into public.memberships (company_id, user_id, role)
  values (home, actor, 'admin') returning * into membership;
  insert into public.memberships (company_id, user_id, role)
  values (home, next_actor, 'admin') returning * into next_membership;
  insert into public.memberships (company_id, user_id, role)
  values (away, away_actor, 'admin') returning * into away_membership;
  recorded := clock_timestamp();

  root := jsonb_build_object('company_id', home, 'approval_id', approval, 'subject_id', subject,
    'id', first_revision, 'revision_number', 1, 'state', 'pending', 'content_commitment', first_commitment,
    'actor_id', actor, 'actor_membership_id', membership.id,
    'actor_membership_updated_at', membership.updated_at, 'created_at', recorded);
  execute pg_temp.consent_revision_insert(root);
  execute pg_temp.consent_revision_insert(root || jsonb_build_object(
    'approval_id', other_approval, 'subject_id', other_subject, 'id', other_revision));
  execute pg_temp.consent_revision_insert(root || jsonb_build_object(
    'company_id', away, 'id', away_revision, 'actor_id', away_actor,
    'actor_membership_id', away_membership.id, 'actor_membership_updated_at', away_membership.updated_at));

  perform pg_temp.assert_consent_revision((select r.id = first_revision and r.state = 'pending'
    and r.content_commitment = decode(first_commitment, 'hex') and r.created_at = recorded
    from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id, r.subject_id) = (home, approval, subject)
    order by r.revision_number desc limit 1), 'tenant and subject resolve the exact first pending revision');

  for fixture in select * from (values
    ('one root per tenant and subject', jsonb_build_object('approval_id', gen_random_uuid()),
      '23505', 'governance_consent_subject_root_key'),
    ('one root per tenant and approval', jsonb_build_object('subject_id', gen_random_uuid()),
      '23505', 'governance_consent_revision_position_key'),
    ('first revision must be pending', jsonb_build_object('state', 'withdrawn', 'content_commitment', null),
      '23514', chain_check),
    ('first revision cannot have a predecessor', jsonb_build_object('predecessor_id', first_revision),
      '23514', chain_check),
    ('approval cannot be its own subject', jsonb_build_object('subject_id', approval),
      '23514', 'governance_consent_revision_identity'),
    ('approval cannot stand in for the revision', jsonb_build_object('id', approval),
      '23514', 'governance_consent_revision_identity'),
    ('revision number must be positive', '{"revision_number":0}'::jsonb, '23514', chain_check)
  ) as f(label, patch, code, constraint_name) loop
    perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(
      root || jsonb_build_object('id', gen_random_uuid()) || fixture.patch),
      fixture.code, fixture.label, fixture.constraint_name);
  end loop;

  replacement := root || jsonb_build_object('id', second_revision, 'revision_number', 2,
    'predecessor_id', first_revision, 'created_at', recorded + interval '1 second',
    'content_commitment', second_commitment);

  for fixture in select * from (values
    ('successor needs a predecessor', '{"predecessor_id":null}'::jsonb, '23514', chain_check),
    ('predecessor must exist', jsonb_build_object('predecessor_id', gen_random_uuid()), '23503', predecessor_fk),
    ('cannot skip a position', '{"revision_number":3}'::jsonb, '23503', predecessor_fk),
    ('tenant cannot borrow a predecessor for the same approval and subject',
      jsonb_build_object('predecessor_id', away_revision), '23503', predecessor_fk),
    ('cannot borrow another approval predecessor',
      jsonb_build_object('predecessor_id', other_revision), '23503', predecessor_fk),
    ('cannot reassign a subject', jsonb_build_object('subject_id', other_subject), '23503', predecessor_fk),
    ('cannot replace a different approval', jsonb_build_object('approval_id', other_approval), '23503', predecessor_fk),
    ('no signed transition', '{"state":"signed"}'::jsonb, '23514', commitment_check),
    ('pending requires a commitment', '{"content_commitment":null}'::jsonb, '23514', commitment_check),
    ('empty commitment', '{"content_commitment":""}'::jsonb, '23514', commitment_check),
    ('short commitment', jsonb_build_object('content_commitment', repeat('12', 31)), '23514', commitment_check),
    ('long commitment', jsonb_build_object('content_commitment', repeat('ab', 33)), '23514', commitment_check),
    ('wrong grant tenant', jsonb_build_object('actor_id', away_actor, 'actor_membership_id', away_membership.id,
      'actor_membership_updated_at', away_membership.updated_at), '23503', 'governance_consent_revision_membership_fkey'),
    ('grant cannot stand in for another actor', jsonb_build_object('actor_id', next_actor), '23503', grant_check),
    ('creation time must be finite', '{"created_at":"infinity"}'::jsonb, '23514', time_check),
    ('grant version must be finite', '{"actor_membership_updated_at":"-infinity"}'::jsonb, '23514', time_check),
    ('creation cannot precede grant', jsonb_build_object('created_at', membership.updated_at - interval '1 microsecond'),
      '23514', time_check)
  ) as f(label, patch, code, constraint_name) loop
    perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(replacement || fixture.patch),
      fixture.code, fixture.label, fixture.constraint_name);
  end loop;

  -- A second contender following the same head cannot take its position. A
  -- stale writer also cannot advance its number without matching the new head.
  execute pg_temp.consent_revision_insert(replacement);
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(replacement || jsonb_build_object('id', gen_random_uuid())),
    '23505', 'competing replacements cannot occupy the same position', 'governance_consent_revision_position_key');
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(replacement ||
    jsonb_build_object('id', gen_random_uuid(), 'revision_number', 3)), '23503', 'stale replacement', predecessor_fk);
  perform pg_temp.assert_consent_revision((select r.id = second_revision and r.state = 'pending'
    and r.content_commitment = decode(second_commitment, 'hex') and r.predecessor_id = first_revision
    from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id, r.subject_id) = (home, approval, subject)
    order by r.revision_number desc limit 1), 'replacement is the only current revision');

  withdrawal := replacement || jsonb_build_object('id', withdrawn_revision, 'revision_number', 3,
    'predecessor_id', second_revision, 'state', 'withdrawn', 'content_commitment', null);
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(
    withdrawal || jsonb_build_object('created_at', recorded)), '23514', 'creation time moves backwards', transition_check);
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(
    withdrawal || jsonb_build_object('content_commitment', second_commitment)),
    '23514', 'withdrawal has no eligible content commitment', commitment_check);
  execute pg_temp.consent_revision_insert(withdrawal);
  perform pg_temp.assert_consent_revision((select r.id = withdrawn_revision and r.state = 'withdrawn'
    and r.content_commitment is null and r.created_at = recorded + interval '1 second'
    from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id, r.subject_id) = (home, approval, subject)
    order by r.revision_number desc limit 1),
    'withdrawal wins even at the same timestamp and cannot fall back to the prior pending revision');

  renewed := root || jsonb_build_object('id', renewed_revision, 'revision_number', 4,
    'predecessor_id', withdrawn_revision, 'created_at', recorded + interval '2 seconds');
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(
    renewed || jsonb_build_object('predecessor_id', second_revision)),
    '23503', 'cannot bypass withdrawal', predecessor_fk);
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(renewed || jsonb_build_object('id', first_revision)),
    '23505', 'cannot reuse the retired revision', 'governance_consent_revision_pkey');
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(
    renewed || '{"state":"withdrawn","content_commitment":null}'::jsonb),
    '23514', 'cannot withdraw an already withdrawn revision', transition_check);
  execute pg_temp.consent_revision_insert(renewed);
  perform pg_temp.assert_consent_revision((select r.id = renewed_revision and r.state = 'pending'
    and r.predecessor_id = withdrawn_revision from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id, r.subject_id) = (home, approval, subject)
    order by r.revision_number desc limit 1), 'renewal requires a fresh pending revision after withdrawal');
  perform pg_temp.deny_consent_revision(format('update %s set state = ''withdrawn'' where company_id = %L and id = %L',
    approval_table, home, first_revision), '55000', 'historical state is immutable');
  perform pg_temp.deny_consent_revision(format('update %s set subject_id = %L where company_id = %L and id = %L',
    approval_table, other_subject, home, renewed_revision), '55000', 'current subject is immutable');
  perform pg_temp.deny_consent_revision(format('delete from %s where company_id = %L and id = %L',
    approval_table, home, second_revision), '55000', 'superseded history cannot be removed');

  candidate := renewed || jsonb_build_object('id', gen_random_uuid(), 'revision_number', 5,
    'predecessor_id', renewed_revision, 'created_at', recorded + interval '3 seconds');
  update public.memberships set workspace_scopes = workspace_scopes where id = membership.id;
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(candidate),
    '23503', 'unchanged role and scope with a stale grant version', grant_check);
  update public.memberships set role = 'member' where id = membership.id returning * into current_membership;
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(candidate || jsonb_build_object(
    'actor_membership_updated_at', current_membership.updated_at)), '23503', 'live grant needs administrator role', grant_check);
  delete from public.memberships where id = membership.id;
  perform pg_temp.deny_consent_revision(pg_temp.consent_revision_insert(candidate),
    '23503', 'a reserved but revoked grant cannot author a new revision', grant_check);
  perform pg_temp.assert_consent_revision((select count(*) = 4
    and count(*) filter (where r.actor_id = actor and r.actor_membership_id = membership.id
      and r.actor_membership_updated_at = membership.updated_at) = 4
    and count(*) filter (where r.id = first_revision and r.content_commitment = decode(first_commitment, 'hex')) = 1
    and count(*) filter (where r.id = second_revision and r.content_commitment = decode(second_commitment, 'hex')) = 1
    from opencharter_private.governance_consent_approval_revisions as r
    where (r.company_id, r.approval_id, r.subject_id) = (home, approval, subject)),
    'the original content commitments and exact authorizations survive grant revocation');

  perform pg_temp.assert_consent_revision((select count(*) = 3 from pg_catalog.pg_trigger
    where tgrelid = approval_table::regclass and tgenabled = 'A' and not tgisinternal
      and tgqual is null and tgnargs = 0
      and ((tgname = 'governance_consent_revision_check' and tgtype = 1 + 4
          and tgfoid = 'opencharter_private.check_governance_consent_revision()'::regprocedure)
        or (tgfoid = 'opencharter_private.reject_history_mutation()'::regprocedure and (
          (tgname = 'governance_consent_revision_keep_history' and tgtype = 1 + 2 + 8 + 16)
          or (tgname = 'governance_consent_revision_keep_history_on_truncate' and tgtype = 2 + 32))))),
    'insert guard and history protections are always enabled');
  perform pg_temp.assert_consent_revision((select relrowsecurity
    and not exists (select 1 from aclexplode(relacl) where grantee = 0)
    from pg_catalog.pg_class where oid = approval_table::regclass), 'RLS enabled and no PUBLIC ACL');
  perform pg_temp.assert_consent_revision((select array_agg(polcmd::text order by polcmd::text) = array['a','d','r','w']
    from pg_catalog.pg_policy where polrelid = approval_table::regclass and polpermissive
      and polroles = array[0::oid]
      and case polcmd when 'a' then polqual is null
        else pg_get_expr(polqual, polrelid) = 'false' end
      and case when polcmd in ('a','w') then pg_get_expr(polwithcheck, polrelid) = 'false'
        else polwithcheck is null end), 'each of the four policies explicitly denies its operation');

  role_probe := pg_temp.consent_revision_insert(candidate || jsonb_build_object(
    'actor_id', next_actor, 'actor_membership_id', next_membership.id,
    'actor_membership_updated_at', next_membership.updated_at));
  grant usage on schema opencharter_private to anon, authenticated, service_role, authenticator;
  foreach rls_phase in array array[false, true] loop
    if rls_phase then
      -- Temporary grants isolate RLS. The shared worker bypasses RLS.
      grant select, insert, update, delete on opencharter_private.governance_consent_approval_revisions
        to anon, authenticated, authenticator;
    end if;

    for db_role in select rolname from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
        and (not rls_phase or not rolbypassrls)
    loop
      if not rls_phase then
        perform pg_temp.assert_consent_revision(not has_table_privilege(db_role, approval_table,
          'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          and not has_any_column_privilege(db_role, approval_table, 'SELECT, INSERT, UPDATE, REFERENCES')
          and not has_function_privilege(db_role, 'opencharter_private.check_governance_consent_revision()', 'EXECUTE'),
          db_role || ' has no table, column or trigger function ACLs');
      end if;
      for app_role in select unnest(case when db_role = 'authenticated'
        then array['admin', 'member', 'counsel', 'finance', 'advisor', 'nonmember'] else array[db_role] end)
      loop
        if db_role = 'authenticated' then
          if app_role = 'nonmember' then
            delete from public.memberships where (company_id, user_id) = (home, caller);
          else
            insert into public.memberships (company_id, user_id, role) values (home, caller, app_role)
            on conflict (company_id, user_id) do update set role = excluded.role;
          end if;
        end if;
        perform set_config('request.jwt.claims', jsonb_build_object('role', db_role, 'sub', caller)::text, true);
        execute format('set local role %I', db_role);
        if db_role = 'authenticated' then
          perform pg_temp.assert_consent_revision(opencharter_private.has_role(home, array[app_role]) =
            (app_role <> 'nonmember')
            and exists (select 1 from public.companies where id = home) = (app_role <> 'nonmember')
            and not exists (select 1 from public.companies where id = away), app_role || ' membership control');
        end if;

        if rls_phase then
          perform pg_temp.assert_consent_revision(not exists (
            select 1 from opencharter_private.governance_consent_approval_revisions where company_id = home)
            and not exists (
            select 1 from opencharter_private.governance_consent_approval_revisions where company_id = away),
            app_role || ' same- and other-tenant RLS read');
          perform pg_temp.deny_consent_revision(role_probe, '42501', app_role || ' RLS insert', null,
            'new row violates row-level security policy');
          -- Constant update and unconditional delete isolate their write policies.
          update opencharter_private.governance_consent_approval_revisions set state = 'withdrawn';
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_revision(affected = 0, app_role || ' RLS update');
          delete from opencharter_private.governance_consent_approval_revisions;
          get diagnostics affected = row_count;
          perform pg_temp.assert_consent_revision(affected = 0, app_role || ' RLS delete');
          perform set_config('request.jwt.claims', jsonb_build_object('role', 'service_role', 'sub', caller)::text, true);
          perform pg_temp.assert_consent_revision(not exists (
            select 1 from opencharter_private.governance_consent_approval_revisions), app_role || ' forged worker claim');
          set local row_security = off;
          perform pg_temp.deny_consent_revision(format('select * from %s', approval_table),
            '42501', app_role || ' cannot disable RLS', null, 'query would be affected by row-level security policy');
        else
          perform pg_temp.deny_consent_revision(format('select * from %s where company_id = %L', approval_table, home),
            '42501', app_role || ' same-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_revision(format('select * from %s where company_id = %L', approval_table, away),
            '42501', app_role || ' other-tenant ACL read', null, 'permission denied for table');
          perform pg_temp.deny_consent_revision(role_probe, '42501', app_role || ' ACL insert', null,
            'permission denied for table');
          perform pg_temp.deny_consent_revision(format('update %s set state = ''withdrawn''', approval_table),
            '42501', app_role || ' ACL update', null, 'permission denied for table');
          perform pg_temp.deny_consent_revision(format('delete from %s', approval_table),
            '42501', app_role || ' ACL delete', null, 'permission denied for table');
        end if;
        set local row_security = on;
        reset role;
      end loop;
    end loop;
  end loop;

  execute role_probe;
  perform pg_temp.assert_consent_revision((select count(*) = 7
    and count(*) filter (where r.company_id = away and r.id = away_revision and r.revision_number = 1) = 1
    and count(*) filter (where r.company_id = home and r.approval_id = other_approval and r.id = other_revision) = 1
    and count(*) filter (where r.company_id = home and r.approval_id = approval and r.revision_number = 5
      and r.actor_id = next_actor and r.predecessor_id = renewed_revision) = 1
    from opencharter_private.governance_consent_approval_revisions as r where r.company_id in (home, away)),
    'owner inserts the valid probe and reads the intact two-tenant history');

  raise exception 'Roll back Governance consent fixtures' using errcode = 'OC204';
exception when sqlstate 'OC204' then
  null;
end;
$$;
