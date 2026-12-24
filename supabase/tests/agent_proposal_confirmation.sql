-- Every fixture and guard in this suite is rolled back by the database runner.
create temporary table proposal_confirmation_cases (
  label text primary key,
  actor_name text not null default 'member',
  run_status text not null default 'running',
  task text not null default 'compliance_close',
  document_name text not null default 'evidence',
  version_name text not null default 'evidence-1',
  time_shift interval not null default interval '0 seconds'
);

insert into proposal_confirmation_cases (label, actor_name) values
  ('admin', 'admin'), ('finance', 'finance'), ('member', 'member'), ('second-member', 'member'),
  ('approve', 'member'), ('reject', 'member'), ('edit', 'member'), ('rollback', 'member'),
  ('legacy-session', 'member'), ('other-request', 'member'), ('stale', 'member'),
  ('read-expiry', 'member'), ('counsel', 'counsel'), ('advisor', 'advisor'),
  ('record-member', 'record-member'), ('equity-finance', 'equity-finance');
insert into proposal_confirmation_cases (label, run_status) values
  ('queued', 'queued'), ('succeeded', 'succeeded'), ('failed', 'failed'), ('cancelled', 'cancelled');
insert into proposal_confirmation_cases (label, task) values ('wrong-task', 'compliance_obligations');
insert into proposal_confirmation_cases (label, document_name, version_name) values
  ('wrong-document-version', 'evidence', 'replacement-1'),
  ('wrong-workspace', 'record', 'record-1'),
  ('privileged', 'legal', 'legal-1');
insert into proposal_confirmation_cases (label, time_shift) values ('expired', interval '-25 hours');

do $$ begin
  perform set_config('opencharter.proposal_confirmation_test', gen_random_uuid()::text, true);
end; $$;

create function pg_temp.proposal_confirmation_id(label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.proposal_confirmation_test') || label)::uuid;
$$;

create function pg_temp.proposal_confirmation_claims(actor_name text, session_name text default null)
returns text language sql as $$
  select jsonb_build_object('role', 'authenticated', 'is_anonymous', false,
    'sub', pg_temp.proposal_confirmation_id(actor_name),
    'session_id', pg_temp.proposal_confirmation_id(coalesce(session_name, actor_name || '-session')))::text;
$$;

create function pg_temp.proposal_confirmation_sql(
  grant_row public.memberships, request_id uuid, run_id uuid, action_id uuid
)
returns text language sql as $$
  select format('select * from public.verify_agent_action_proposal(%L, %L, %L, %L, %L, %L, %L)',
    grant_row.company_id, grant_row.user_id, grant_row.id, grant_row.updated_at,
    request_id, run_id, action_id);
$$;

create function pg_temp.proposal_confirmation_denied(statement text, label text)
returns void language plpgsql as $$
begin
  execute statement;
  raise exception 'Proposal confirmation unexpectedly succeeded: %', label;
exception when insufficient_privilege then
  null;
end;
$$;

do $$
declare
  home uuid := pg_temp.proposal_confirmation_id('home');
  foreign_company uuid := pg_temp.proposal_confirmation_id('foreign');
  admin uuid := pg_temp.proposal_confirmation_id('admin');
  member uuid := pg_temp.proposal_confirmation_id('member');
  obligation uuid := pg_temp.proposal_confirmation_id('obligation');
  revised_obligation uuid := pg_temp.proposal_confirmation_id('revised-obligation');
  main_request uuid := pg_temp.proposal_confirmation_id('request-member');
  main_run uuid := pg_temp.proposal_confirmation_id('run-member');
  main_action uuid := pg_temp.proposal_confirmation_id('action-member');
  admin_grant public.memberships;
  member_grant public.memberships;
  candidate_grant public.memberships;
  candidate record;
  stored opencharter_private.agent_actions;
  receipt record;
  approval jsonb;
  decision jsonb;
  replacement_request uuid;
  replacement_action uuid;
  member_claims text := pg_temp.proposal_confirmation_claims('member');
  member_call text;
  role_name text;
  table_name regclass;
  proposed_at timestamptz := date_trunc('second', clock_timestamp()) - interval '1.876544 seconds';
begin
  insert into public.companies (id, name)
  values (home, 'Fictional Closure Team'), (foreign_company, 'Fictional Other Team');
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  select id, id::text || '@example.test', now(), false
  from unnest(array['admin', 'other-admin', 'member', 'finance', 'counsel', 'advisor',
    'record-member', 'equity-finance', 'nonmember']) as users(name)
  cross join lateral (select pg_temp.proposal_confirmation_id(name) as id) as ids;
  insert into auth.sessions (id, user_id)
  select pg_temp.proposal_confirmation_id(name || '-session'), pg_temp.proposal_confirmation_id(name)
  from unnest(array['admin', 'other-admin', 'member', 'finance', 'counsel', 'advisor',
    'record-member', 'equity-finance', 'nonmember']) as users(name)
  union all select pg_temp.proposal_confirmation_id('second-session'), member;
  insert into public.memberships (company_id, user_id, role, workspace_scopes, updated_at)
  select company, pg_temp.proposal_confirmation_id(name), role, scopes, '2026-12-01 12:00:00.123456+00'
  from (values
    (home, 'admin', 'admin', '{}'::text[]), (home, 'other-admin', 'admin', '{}'::text[]),
    (home, 'member', 'member', array['compliance', 'record']),
    (home, 'finance', 'finance', array['compliance']), (home, 'counsel', 'counsel', array['legal']),
    (home, 'advisor', 'advisor', array['fundraising']),
    (home, 'record-member', 'member', array['record']), (home, 'equity-finance', 'finance', array['equity']),
    (foreign_company, 'member', 'member', array['compliance'])
  ) as grants(company, name, role, scopes);
  select m.* into strict admin_grant from public.memberships as m where m.company_id = home and m.user_id = admin;
  select m.* into strict member_grant from public.memberships as m where m.company_id = home and m.user_id = member;
  member_call := pg_temp.proposal_confirmation_sql(member_grant, main_request, main_run, main_action);

  -- These fixture encodings contain no document or key material.
  insert into public.company_keys (company_id, wrapped_key)
  values (home, jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1,
    'nonce', repeat('A', 16), 'ciphertext', repeat('A', 43), 'tag', repeat('A', 22)));
  insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
  select home, pg_temp.proposal_confirmation_id(name), 'Fictional evidence', 'compliance', scope, privileged, admin
  from (values ('evidence', 'compliance', false), ('replacement', 'compliance', false),
    ('record', 'record', false), ('legal', 'legal', true)) as documents(name, scope, privileged);
  insert into public.document_versions (company_id, document_id, id, version_number,
    media_type, size_bytes, content_sha256, encrypted_payload, created_by)
  select home, pg_temp.proposal_confirmation_id(name), pg_temp.proposal_confirmation_id(name || '-' || number),
    number, 'application/pdf', 0, repeat('0', 64), jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
      'ciphertext', '', 'tag', repeat('A', 22)), admin
  from (values ('evidence', 1), ('evidence', 2), ('replacement', 1), ('record', 1), ('legal', 1))
    as versions(name, number);

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim', '', true);
  perform set_config('request.jwt.claims', pg_temp.proposal_confirmation_claims('admin'), true);
  insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
    source_citation, last_reviewed_on, created_at, updated_at, created_by)
  select home, target, 'Fictional filing', 'deadline', date '2028-06-01', admin,
    'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), admin
  from unnest(array[obligation, revised_obligation]) as obligations(target);

  -- Seed otherwise exact bindings even for roles or scopes that cannot register this run.
  alter table opencharter_private.agent_runs disable trigger agent_runs_check_membership;
  insert into opencharter_private.agent_runs (company_id, id, request_id, actor_id, membership_id,
    membership_updated_at, invocation_session_id, workspace_scope, run_kind, task, status, created_at)
  select home, pg_temp.proposal_confirmation_id('run-' || c.label),
    pg_temp.proposal_confirmation_id('request-' || c.label), m.user_id, m.id, m.updated_at,
    case when c.label <> 'legacy-session' then pg_temp.proposal_confirmation_id(c.actor_name || '-session') end,
    'compliance', 'interactive', c.task, c.run_status, proposed_at - interval '1 minute'
  from proposal_confirmation_cases as c
  join public.memberships as m on m.company_id = home and m.user_id = pg_temp.proposal_confirmation_id(c.actor_name);
  alter table opencharter_private.agent_runs enable trigger agent_runs_check_membership;

  insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
    membership_updated_at, obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
    proposed_at, expires_at)
  select home, pg_temp.proposal_confirmation_id('action-' || c.label), r.id,
    case when c.label = 'other-request' then pg_temp.proposal_confirmation_id('unregistered-request')
      else r.request_id end,
    r.actor_id, r.membership_id, r.membership_updated_at,
    case when c.label = 'stale' then revised_obligation else obligation end, 1,
    pg_temp.proposal_confirmation_id(c.document_name), pg_temp.proposal_confirmation_id(c.version_name),
    proposed_at + c.time_shift, proposed_at + c.time_shift + interval '24 hours'
  from proposal_confirmation_cases as c
  join opencharter_private.agent_runs as r
    on r.company_id = home and r.id = pg_temp.proposal_confirmation_id('run-' || c.label)
  where c.label not in ('rollback', 'read-expiry');

  -- Delay the real evidence read in a subtransaction that restores the original table.
  declare
    deadline timestamptz;
    deadline_kind text;
    confirmation_call text;
    previous_reads bigint;
  begin
    create temporary sequence proposal_confirmation_evidence_reads;
    create function pg_temp.delay_proposal_confirmation_evidence()
    returns boolean language plpgsql as $delay$
    begin
      perform nextval('pg_temp.proposal_confirmation_evidence_reads');
      perform pg_sleep_until(current_setting('opencharter.proposal_confirmation_deadline')::timestamptz);
      return true;
    end;
    $delay$;
    alter table public.documents rename to proposal_confirmation_documents;
    create view public.documents as
      select d.* from public.proposal_confirmation_documents as d
      where case when d.id = pg_temp.proposal_confirmation_id('evidence')
        then pg_temp.delay_proposal_confirmation_evidence() else true end;

    perform set_config('request.jwt.claims', member_claims, true);
    foreach deadline_kind in array array['session', 'proposal'] loop
      select case when is_called then last_value else 0 end into previous_reads
        from pg_temp.proposal_confirmation_evidence_reads;
      deadline := clock_timestamp() + interval '2 seconds';
      perform set_config('opencharter.proposal_confirmation_deadline', deadline::text, true);
      if deadline_kind = 'session' then
        update auth.sessions set not_after = deadline where id = pg_temp.proposal_confirmation_id('member-session');
        confirmation_call := member_call;
      else
        insert into opencharter_private.agent_actions (company_id, id, run_id, request_id, actor_id, membership_id,
          membership_updated_at, obligation_id, obligation_revision, evidence_document_id, evidence_document_version_id,
          proposed_at, expires_at)
        values (home, pg_temp.proposal_confirmation_id('action-read-expiry'),
          pg_temp.proposal_confirmation_id('run-read-expiry'), pg_temp.proposal_confirmation_id('request-read-expiry'),
          member, member_grant.id, member_grant.updated_at, obligation, 1,
          pg_temp.proposal_confirmation_id('evidence'), pg_temp.proposal_confirmation_id('evidence-1'),
          deadline - interval '24 hours', deadline);
        confirmation_call := pg_temp.proposal_confirmation_sql(member_grant,
          pg_temp.proposal_confirmation_id('request-read-expiry'), pg_temp.proposal_confirmation_id('run-read-expiry'),
          pg_temp.proposal_confirmation_id('action-read-expiry'));
      end if;

      if clock_timestamp() >= deadline then
        raise exception 'Proposal confirmation deadline passed before the read: %', deadline_kind;
      end if;
      set local role authenticated;
      perform pg_temp.proposal_confirmation_denied(confirmation_call, deadline_kind || ' expired during the read');
      reset role;
      -- Sequence increments survive the denial and prove the read reached the delay.
      if not exists (
        select 1 from pg_temp.proposal_confirmation_evidence_reads where is_called and last_value > previous_reads
      ) then
        raise exception 'Proposal confirmation never reached the delayed read: %', deadline_kind;
      end if;
      if deadline_kind = 'session' then
        update auth.sessions set not_after = null where id = pg_temp.proposal_confirmation_id('member-session');
      end if;
    end loop;
    raise sqlstate 'P0114';
  exception when sqlstate 'P0114' then
    null;
  end;

  -- The service proposes in its own scope. Aborting that write leaves no receipt.
  begin
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    set local role service_role;
    select p.action_id into strict replacement_action from public.propose_obligation_closure(
      home, member, member_grant.id, member_grant.updated_at, pg_temp.proposal_confirmation_id('run-rollback'),
      member_claims::jsonb, pg_temp.proposal_confirmation_id('request-rollback'), obligation, 1,
      pg_temp.proposal_confirmation_id('evidence'), pg_temp.proposal_confirmation_id('evidence-1')
    ) as p;
    raise sqlstate 'P0114';
  exception when sqlstate 'P0114' then
    null;
  end;
  perform set_config('request.jwt.claims', member_claims, true);
  set local role authenticated;
  perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
    pg_temp.proposal_confirmation_id('request-rollback'), pg_temp.proposal_confirmation_id('run-rollback'),
    replacement_action), 'rolled-back service proposal');
  reset role;

  -- Exercise the separate administrator paths for decisions and a changed obligation revision.
  perform set_config('request.jwt.claims', pg_temp.proposal_confirmation_claims('admin'), true);
  set local role authenticated;
  perform public.save_obligation(home, 'Revised fictional filing', 'deadline', '2028-06-01',
    admin, 'Example rule 1', 'Fictional handbook', '2026-01-01', null, revised_obligation, 1);
  foreach role_name in array array['approve', 'reject', 'edit'] loop
    approval := public.review_agent_action(home, admin, admin_grant.id, admin_grant.updated_at,
      pg_temp.proposal_confirmation_id('action-' || role_name));
    decision := public.decide_agent_action(home, admin, admin_grant.id, admin_grant.updated_at,
      (approval ->> 'action_id')::uuid, (approval ->> 'review_id')::uuid, role_name,
      case when role_name = 'edit' then pg_temp.proposal_confirmation_id('replacement') end,
      case when role_name = 'edit' then pg_temp.proposal_confirmation_id('replacement-1') end);
  end loop;
  reset role;
  replacement_action := (decision ->> 'replacement_action_id')::uuid;
  select a.request_id into strict replacement_request from opencharter_private.agent_actions as a
    where a.company_id = home and a.id = replacement_action;

  -- Catch writes even if a statement would affect no rows. The guard subtransaction rolls back.
  begin
    create function opencharter_private.proposal_confirmation_reject_write()
    returns trigger language plpgsql as $guard$
    begin
      raise exception 'Proposal confirmation attempted to write to %', tg_table_name;
    end;
    $guard$;
    foreach table_name in array array[
      'opencharter_private.agent_actions'::regclass, 'opencharter_private.agent_action_decisions'::regclass,
      'opencharter_private.agent_action_reviews'::regclass, 'opencharter_private.agent_action_executions'::regclass,
      'opencharter_private.agent_runs'::regclass, 'opencharter_private.agent_run_invocations'::regclass,
      'opencharter_private.agent_run_events'::regclass, 'opencharter_private.agent_jobs'::regclass,
      'public.obligations'::regclass, 'public.events'::regclass, 'public.audit_log'::regclass
    ] loop
      execute format('create trigger proposal_confirmation_read_only before insert or update or delete on %s
        for each statement execute function opencharter_private.proposal_confirmation_reject_write()', table_name);
    end loop;

    for candidate in select * from proposal_confirmation_cases where label not in ('rollback', 'read-expiry') loop
      select m.* into strict candidate_grant from public.memberships as m
        where m.company_id = home and m.user_id = pg_temp.proposal_confirmation_id(candidate.actor_name);
      select a.* into strict stored from opencharter_private.agent_actions as a
        where a.company_id = home and a.id = pg_temp.proposal_confirmation_id('action-' || candidate.label);
      perform set_config('request.jwt.claims', pg_temp.proposal_confirmation_claims(candidate.actor_name), true);
      set local role authenticated;
      if candidate.label in ('admin', 'finance', 'member', 'second-member') then
        execute pg_temp.proposal_confirmation_sql(candidate_grant, stored.request_id, stored.run_id, stored.id)
          into strict receipt;
        if to_jsonb(receipt) is distinct from (
          (to_jsonb(stored) - array['id', 'company_id', 'actor_id', 'run_id', 'request_id',
            'membership_id', 'membership_updated_at']) || jsonb_build_object('action_id', stored.id)
        ) then
          raise exception 'Receipt must match exactly the T39 proposal fields: %', candidate.label;
        end if;
      else
        perform pg_temp.proposal_confirmation_denied(
          pg_temp.proposal_confirmation_sql(candidate_grant, stored.request_id, stored.run_id, stored.id), candidate.label);
      end if;
      reset role;
    end loop;

    perform set_config('request.jwt.claims', member_claims, true);
    select m.* into strict candidate_grant from public.memberships as m
      where m.company_id = foreign_company and m.user_id = member;
    set local role authenticated;
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(candidate_grant,
      main_request, main_run, main_action), 'same user with live grant in another tenant');
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
      pg_temp.proposal_confirmation_id('request-second-member'), main_run, main_action), 'another request');
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
      main_request, pg_temp.proposal_confirmation_id('run-second-member'), main_action), 'another run');
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
      main_request, main_run, pg_temp.proposal_confirmation_id('action-second-member')), 'another action');
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
      pg_temp.proposal_confirmation_id('request-edit'), pg_temp.proposal_confirmation_id('run-edit'),
      replacement_action), 'edited replacement with original request');
    perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(member_grant,
      replacement_request, pg_temp.proposal_confirmation_id('run-edit'), replacement_action),
      'edited replacement with generated request');
    perform pg_temp.proposal_confirmation_denied('select * from opencharter_private.agent_actions',
      'direct proposal read');
    perform pg_temp.proposal_confirmation_denied(format(
      'select * from public.list_pending_agent_actions(%L, %L, %L, %L)',
      home, member, member_grant.id, member_grant.updated_at), 'member still cannot list the administrator inbox');
    perform set_config('request.jwt.claims', pg_temp.proposal_confirmation_claims('member', 'second-session'), true);
    perform pg_temp.proposal_confirmation_denied(member_call, 'other active session of original proposer');
    reset role;

    foreach role_name in array array['other-admin', 'counsel', 'advisor', 'record-member', 'equity-finance', 'nonmember'] loop
      select m.* into candidate_grant from public.memberships as m
        where m.company_id = home and m.user_id = pg_temp.proposal_confirmation_id(role_name);
      if not found then
        candidate_grant.company_id := home;
        candidate_grant.user_id := pg_temp.proposal_confirmation_id(role_name);
      end if;
      perform set_config('request.jwt.claims', pg_temp.proposal_confirmation_claims(role_name), true);
      set local role authenticated;
      perform pg_temp.proposal_confirmation_denied(member_call, role_name || ' cannot impersonate the proposer');
      perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(candidate_grant,
        main_request, main_run, main_action), role_name || ' cannot confirm the member proposal');
      reset role;
    end loop;

    foreach table_name in array array[
      'opencharter_private.agent_actions'::regclass, 'opencharter_private.agent_action_reviews'::regclass,
      'opencharter_private.agent_action_decisions'::regclass, 'opencharter_private.agent_runs'::regclass
    ] loop
      foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
        if has_table_privilege(role_name, table_name, 'SELECT, INSERT, UPDATE, DELETE') then
          raise exception 'Unexpected direct table grant on % for %', table_name, role_name;
        end if;
      end loop;
    end loop;
    foreach role_name in array array['anon', 'service_role'] loop
      if has_function_privilege(role_name,
        'public.verify_agent_action_proposal(uuid,uuid,uuid,timestamptz,uuid,uuid,uuid)', 'EXECUTE') then
        raise exception 'Proposal confirmation execute grant is too broad: %', role_name;
      end if;
      execute format('set local role %I', role_name);
      perform pg_temp.proposal_confirmation_denied(member_call, role_name || ' cannot confirm a proposal');
      reset role;
    end loop;
    raise sqlstate 'P0114';
  exception when sqlstate 'P0114' then
    null;
  end;

  perform set_config('request.jwt.claims', member_claims, true);
  update auth.sessions set not_after = clock_timestamp()
    where id = pg_temp.proposal_confirmation_id('member-session');
  set local role authenticated;
  perform pg_temp.proposal_confirmation_denied(member_call, 'expired original session');
  reset role;
  update auth.sessions set not_after = null where id = pg_temp.proposal_confirmation_id('member-session');

  update public.memberships as m set workspace_scopes = array['record'] where m.id = member_grant.id;
  set local role authenticated;
  perform pg_temp.proposal_confirmation_denied(member_call, 'revoked Compliance scope');
  reset role;
  update public.memberships as m set workspace_scopes = member_grant.workspace_scopes
    where m.id = member_grant.id returning m.* into strict candidate_grant;
  set local role authenticated;
  perform pg_temp.proposal_confirmation_denied(member_call, 'restored scope with stale version');
  perform pg_temp.proposal_confirmation_denied(pg_temp.proposal_confirmation_sql(candidate_grant,
    main_request, main_run, main_action), 'new version cannot substitute for saved grant');
  reset role;
end;
$$;
