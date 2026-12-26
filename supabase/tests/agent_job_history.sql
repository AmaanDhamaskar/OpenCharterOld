-- The isolated database runner rolls back every fixture in this file.
create function pg_temp.assert_job_history(p_ok boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_ok is distinct from true then
    raise exception 'Agent job history test failed: %', p_label;
  end if;
end;
$$;

create function pg_temp.deny_job_history(p_statement text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  execute p_statement;
  raise exception 'Agent job history unexpectedly succeeded' using errcode = 'OC055';
exception when others then
  if sqlstate <> p_code then
    raise exception 'Agent job history test failed: % (expected %, got %)', p_label, p_code, sqlstate;
  end if;
end;
$$;

create function pg_temp.job_history_envelope()
returns jsonb language sql as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'ciphertext', '', 'tag', repeat('A', 22));
$$;

create function pg_temp.job_wrapped_key()
returns jsonb language sql as $$
  select jsonb_build_object('formatVersion', 1, 'masterKeyVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
$$;

create function pg_temp.job_journal_key_sql(p_binding uuid[], p_candidate jsonb default null)
returns text language sql as $$
  select format('select * from public.resolve_agent_job_journal_key(%s, %L)',
    (select string_agg(quote_nullable(id), ', ' order by ordinal)
     from unnest(p_binding) with ordinality as ids(id, ordinal)), p_candidate);
$$;

create function pg_temp.deny_job_history_operations(p_binding uuid[], p_code text, p_label text)
returns void language plpgsql as $$
declare
  binding text;
begin
  select string_agg(quote_nullable(id), ', ' order by ordinal) into binding
  from unnest(p_binding) with ordinality as ids(id, ordinal);
  perform pg_temp.deny_job_history(format(
    'select * from public.append_agent_job_event(%s, 1, gen_random_uuid(), ''checkpoint'', pg_temp.job_history_envelope())',
    binding), p_code, p_label || ' append');
  perform pg_temp.deny_job_history(format(
    'select * from public.read_agent_job_events(%s, 0, 1)', binding), p_code, p_label || ' events');
  perform pg_temp.deny_job_history(format(
    'select * from public.read_agent_job_manifest(%s, 0, null, 1)', binding), p_code, p_label || ' manifest');
  perform pg_temp.deny_job_history(pg_temp.job_journal_key_sql(p_binding), p_code, p_label || ' key');
end;
$$;

create temporary sequence job_history_expiry_probe;

create function pg_temp.delay_job_history_append()
returns trigger language plpgsql as $$
declare
  cutoff text := current_setting('opencharter.test_job_history_cutoff', true);
begin
  if cutoff is not null and cutoff <> '' then
    perform nextval('pg_temp.job_history_expiry_probe');
    perform pg_sleep_until(cutoff::timestamptz + interval '10 milliseconds');
  end if;
  return new;
end;
$$;

create trigger job_history_expiry_probe before insert on opencharter_private.agent_run_events
for each row execute function pg_temp.delay_job_history_append();

create trigger job_history_key_expiry_probe before insert on public.company_keys
for each row execute function pg_temp.delay_job_history_append();

do $$
declare
  home uuid := gen_random_uuid();
  away uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  actor_session uuid := gen_random_uuid();
  actor_grant public.memberships;
  scope text;
  task text;
  schedule_id uuid;
  sweep record;
  claim jsonb;
  job uuid;
  token uuid;
  owner uuid;
  fence uuid;
  binding uuid[];
  invalid uuid[];
  event_payload uuid;
  envelope jsonb := pg_temp.job_history_envelope();
  receipt record;
  retry record;
  page record;
  manifest record;
  cutoff timestamptz;
  candidate jsonb := pg_temp.job_wrapped_key();
  journal_key record;
  role_name text;
  helper text;
begin
  insert into auth.users (id, email, email_confirmed_at, is_anonymous)
  values (actor, actor::text || '@example.test', now(), false);
  insert into auth.sessions (id, user_id) values (actor_session, actor);
  insert into public.companies (id, name) values (home, 'Fictional History Sweeps'), (away, 'Fictional Tenant');
  insert into public.memberships (company_id, user_id, role) values (home, actor, 'admin'), (away, actor, 'admin');
  select m.* into strict actor_grant from public.memberships as m where m.company_id = home and m.user_id = actor;

  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    foreach helper in array array[
      'append_agent_history_event(uuid,uuid,integer,uuid,text,jsonb)',
      'read_agent_history_page(uuid,uuid,uuid,integer,integer)',
      'read_agent_history_manifest(uuid,uuid,integer,integer,integer)',
      'lock_agent_job_history(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid)'
    ] loop
      perform pg_temp.assert_job_history(not has_function_privilege(
        role_name, 'opencharter_private.' || helper, 'EXECUTE'), role_name || ' cannot call ' || helper);
    end loop;
  end loop;

  for scope, task in values ('equity', 'record_integrity'), ('compliance', 'compliance_deadlines') loop
    perform set_config('request.jwt.claims', jsonb_build_object(
      'role', 'authenticated', 'sub', actor, 'is_anonymous', false, 'session_id', actor_session)::text, true);
    set local role authenticated;
    select s.schedule_id into strict schedule_id from public.change_sweep_schedule(
      home, actor, actor_grant.id, actor_grant.updated_at, scope, task, 'enroll', 0, 10, true
    ) as s;
    reset role;
    select * into strict sweep from opencharter_private.create_sweep_run_and_job(home, schedule_id, 1);
    job := sweep.job_id;
    fence := gen_random_uuid();
    event_payload := gen_random_uuid();

    set local role service_role;
    claim := public.claim_agent_job(home);
    perform pg_temp.assert_job_history((claim ->> 'job_id')::uuid = job, 'claim exact enrolled sweep');
    token := (claim ->> 'lease_token')::uuid;
    binding := array[home, sweep.run_id, job, token, null, null, null, null];
    perform pg_temp.deny_job_history_operations(binding, 'P0002', 'lease alone has no journal authority');
    owner := (public.acquire_agent_invocation(home, sweep.run_id, fence, null, job, token) ->> 'invocation_id')::uuid;
    binding[5] := owner;
    binding[6] := fence;
    if scope = 'equity' then
      perform pg_temp.deny_job_history(pg_temp.job_journal_key_sql(binding), 'P0002', 'sweep key does not exist');
      perform pg_temp.deny_job_history(pg_temp.job_journal_key_sql(binding, '{}'::jsonb),
        '22023', 'sweep rejects a malformed key candidate');
      reset role;

      cutoff := clock_timestamp() + interval '2 seconds';
      update opencharter_private.agent_run_invocations as i set expires_at = cutoff
      where i.company_id = home and i.run_id = sweep.run_id;
      perform set_config('opencharter.test_job_history_cutoff', cutoff::text, true);
      set local role service_role;
      perform pg_temp.deny_job_history(pg_temp.job_journal_key_sql(binding, candidate),
        'P0002', 'invocation expires during key insertion');
      reset role;
      perform set_config('opencharter.test_job_history_cutoff', '', true);
      perform pg_temp.assert_job_history((select is_called from pg_temp.job_history_expiry_probe) and not exists (
        select 1 from public.company_keys as k where k.company_id = home
      ), 'expiry after insert begins rolls back the wrapped key');

      set local role service_role;
      owner := (public.acquire_agent_invocation(home, sweep.run_id, fence, null, job, token) ->> 'invocation_id')::uuid;
      binding[5] := owner;
      execute pg_temp.job_journal_key_sql(binding, candidate) into strict journal_key;
      perform pg_temp.assert_job_history(to_jsonb(journal_key) = jsonb_build_object(
        'company_id', home, 'run_id', sweep.run_id, 'wrapped_key', candidate), 'verified sweep initializes the key');
    end if;
    execute pg_temp.job_journal_key_sql(binding) into strict journal_key;
    perform pg_temp.assert_job_history(journal_key.company_id = home and journal_key.run_id = sweep.run_id
      and journal_key.wrapped_key = candidate, 'exact sweep reuses the company key');
    select * into strict manifest from public.read_agent_job_manifest(
      home, sweep.run_id, job, token, owner, fence, null, null, 0, null, 1);
    perform pg_temp.assert_job_history(manifest.run_id = sweep.run_id and manifest.run_status = 'running'
      and manifest.through_sequence = 0 and manifest.entries = '[]'::jsonb, 'discover an empty sweep journal');

    select * into strict receipt from public.append_agent_job_event(
      home, sweep.run_id, job, token, owner, fence, null, null, 1, event_payload, 'checkpoint', envelope);
    select * into strict retry from public.append_agent_job_event(
      home, sweep.run_id, job, token, owner, fence, null, null, 1, event_payload, 'checkpoint', envelope);
    perform pg_temp.assert_job_history(receipt = retry and receipt.actor_id = actor and receipt.company_id = home,
      'exact sweep retry preserves original receipt and actor');
    perform pg_temp.deny_job_history(format(
      'select * from public.append_agent_job_event(%L,%L,%L,%L,%L,%L,null,null,1,%L,''output'',%L)',
      home, sweep.run_id, job, token, owner, fence, event_payload, envelope), '23505', 'payload purpose conflict');
    perform pg_temp.deny_job_history(format(
      'select * from public.append_agent_job_event(%L,%L,%L,%L,%L,%L,null,null,3,gen_random_uuid(),''input'',%L)',
      home, sweep.run_id, job, token, owner, fence, envelope), '22023', 'append cannot skip the sequence');
    perform pg_temp.deny_job_history(format(
      'select * from public.append_agent_job_event(%L,%L,%L,%L,%L,%L,null,null,2,gen_random_uuid(),''input'',''{}'')',
      home, sweep.run_id, job, token, owner, fence), '22023', 'append rejects a malformed envelope');
    perform public.append_agent_job_event(home, sweep.run_id, job, token, owner, fence,
      null, null, 2, gen_random_uuid(), 'tool-result', envelope);
    select * into strict page from public.read_agent_job_events(
      home, sweep.run_id, job, token, owner, fence, null, null, 0, 1);
    select * into strict manifest from public.read_agent_job_manifest(
      home, sweep.run_id, job, token, owner, fence, null, null, 0, null, 1);
    perform pg_temp.assert_job_history(page.sequence = 1 and page.payload_id = event_payload
      and page.envelope = envelope and page.actor_id = actor and manifest.through_sequence = 2
      and manifest.next_after_sequence = 1 and manifest.entries = jsonb_build_array(
        jsonb_build_object('sequence', 1, 'payload_id', event_payload, 'purpose', 'checkpoint')),
      'bounded event page agrees with the pinned manifest');
    perform public.append_agent_job_event(home, sweep.run_id, job, token, owner, fence,
      null, null, 3, gen_random_uuid(), 'output', envelope);
    select * into strict manifest from public.read_agent_job_manifest(
      home, sweep.run_id, job, token, owner, fence, null, null, 1, manifest.through_sequence, 1);
    perform pg_temp.assert_job_history(manifest.through_sequence = 2 and manifest.committed_last_sequence = 3
      and manifest.next_after_sequence is null and manifest.entries -> 0 ->> 'purpose' = 'tool-result',
      'following the pinned prefix excludes the later append');
    perform pg_temp.deny_job_history(format(
      'select * from public.read_agent_job_events(%L,%L,%L,%L,%L,%L,null,null,0,5)',
      home, sweep.run_id, job, token, owner, fence), '22023', 'ciphertext pages enforce the limit');
    perform pg_temp.deny_job_history(format(
      'select * from public.read_agent_job_manifest(%L,%L,%L,%L,%L,%L,null,null,1,null,100)',
      home, sweep.run_id, job, token, owner, fence), '22023', 'manifest continuation pins a prefix');

    for field in 1..8 loop
      invalid := binding;
      invalid[field] := case when field = 1 then away else gen_random_uuid() end;
      perform pg_temp.deny_job_history_operations(invalid, 'P0002', 'sweep binding field ' || field);
    end loop;
    reset role;
    foreach role_name in array array['anon', 'authenticated'] loop
      execute format('set local role %I', role_name);
      perform pg_temp.deny_job_history_operations(binding, '42501', role_name || ' cannot use a valid sweep binding');
      reset role;
    end loop;

    if scope = 'equity' then
      cutoff := clock_timestamp() + interval '2 seconds';
      update opencharter_private.agent_run_invocations as i set expires_at = cutoff
      where i.company_id = home and i.run_id = sweep.run_id;
      perform set_config('opencharter.test_job_history_cutoff', cutoff::text, true);
      set local role service_role;
      perform pg_temp.deny_job_history(format(
        'select * from public.append_agent_job_event(%L,%L,%L,%L,%L,%L,null,null,4,gen_random_uuid(),''checkpoint'',%L)',
        home, sweep.run_id, job, token, owner, fence, envelope), 'P0002', 'ownership expires during insert');
      reset role;
      perform set_config('opencharter.test_job_history_cutoff', '', true);
      perform pg_temp.assert_job_history((select is_called from pg_temp.job_history_expiry_probe) and not exists (
        select 1 from opencharter_private.agent_run_events as e
        where e.company_id = home and e.run_id = sweep.run_id and e.sequence = 4
      ), 'expiry after insert work begins rolls back the append');

      update opencharter_private.agent_jobs as j set lease_expires_at = clock_timestamp() - interval '1 second'
      where j.company_id = home and j.id = job;
      set local role service_role;
      perform pg_temp.deny_job_history_operations(binding, 'P0002', 'expired lease');
      claim := public.claim_agent_job(home);
      token := (claim ->> 'lease_token')::uuid;
      owner := (public.acquire_agent_invocation(home, sweep.run_id, fence, null, job, token)
        ->> 'invocation_id')::uuid;
      perform pg_temp.assert_job_history(token <> binding[4] and owner <> binding[5], 'recovery replaces both fences');
      perform pg_temp.deny_job_history_operations(binding, 'P0002', 'old attempt after recovery');
      binding[4] := token;
      binding[5] := owner;
      select * into strict retry from public.append_agent_job_event(
        home, sweep.run_id, job, token, owner, fence, null, null, 1, event_payload, 'checkpoint', envelope);
      perform pg_temp.assert_job_history(receipt = retry, 'reclaimed sweep retries the durable event');
      reset role;

      set local role authenticated;
      perform public.change_sweep_schedule(home, actor, actor_grant.id, actor_grant.updated_at,
        scope, task, 'pause', 1, null, true);
      reset role;
      set local role service_role;
      perform pg_temp.deny_job_history_operations(binding, 'P0002', 'paused schedule');
      reset role;
    else
      update auth.users set banned_until = clock_timestamp() + interval '1 hour' where id = actor;
      set local role service_role;
      perform pg_temp.deny_job_history_operations(binding, 'P0002', 'banned sweep account');
      reset role;
      update auth.users set banned_until = null where id = actor;
      update public.memberships set role = 'member', workspace_scopes = array['compliance']
      where company_id = home and user_id = actor;
      set local role service_role;
      perform pg_temp.deny_job_history_operations(binding, 'P0002', 'changed enrollment grant');
      reset role;
    end if;
  end loop;
end;
$$;

-- Exercise both delivery orders on independent runs using T14's real decisions.
do $$
declare
  replacement_first boolean;
  home uuid;
  actor uuid;
  reviewer uuid;
  actor_session uuid;
  review_session uuid;
  actor_claims jsonb;
  actor_grant public.memberships;
  review_grant public.memberships;
  run uuid;
  target uuid;
  evidence uuid;
  initial_version uuid;
  replacement_version uuid;
  root_action uuid;
  replacement_action uuid;
  review_id uuid;
  edit_decision uuid;
  approval_decision uuid;
  first_decision uuid;
  decision uuid;
  action uuid;
  job uuid;
  token uuid;
  owner uuid;
  fence uuid;
  envelope jsonb := pg_temp.job_history_envelope();
  initial_payload uuid;
  claim jsonb;
  edited jsonb;
  binding uuid[];
  interactive_args text;
  invalid uuid[];
  page record;
  manifest record;
  journal_key record;
  disallowed_purpose text;
  terminal_state text;
begin
  foreach replacement_first in array array[false, true] loop
    home := gen_random_uuid();
    actor := gen_random_uuid();
    reviewer := gen_random_uuid();
    actor_session := gen_random_uuid();
    review_session := gen_random_uuid();
    target := gen_random_uuid();
    evidence := gen_random_uuid();
    initial_version := gen_random_uuid();
    replacement_version := gen_random_uuid();
    initial_payload := gen_random_uuid();
    actor_claims := jsonb_build_object(
      'role', 'authenticated', 'sub', actor, 'is_anonymous', false, 'session_id', actor_session);
    insert into auth.users (id, email, email_confirmed_at, is_anonymous)
    values (actor, actor::text || '@example.test', now(), false), (reviewer, reviewer::text || '@example.test', now(), false);
    insert into auth.sessions (id, user_id) values (actor_session, actor), (review_session, reviewer);
    insert into public.companies (id, name) values (home, 'Fictional History Decisions');
    insert into public.memberships (company_id, user_id, role, workspace_scopes)
    values (home, actor, 'member', array['compliance']), (home, reviewer, 'admin', '{}');
    select m.* into strict actor_grant from public.memberships as m where m.company_id = home and m.user_id = actor;
    select m.* into strict review_grant from public.memberships as m where m.company_id = home and m.user_id = reviewer;
    insert into public.company_keys (company_id, wrapped_key) values (home, pg_temp.job_wrapped_key());
    insert into public.documents (company_id, id, title, folder, workspace_scope, privileged, created_by)
    values (home, evidence, 'Fictional evidence', 'compliance', 'compliance', false, reviewer);
    insert into public.document_versions (company_id, id, document_id, version_number,
      media_type, size_bytes, content_sha256, encrypted_payload, created_by)
    select home, v.id, evidence, v.number, 'application/pdf', 0, repeat('0', 64), envelope, reviewer
    from (values (initial_version, 1), (replacement_version, 2)) as v(id, number);
    insert into public.obligations (company_id, id, title, kind, due_on, owner_id, rule_reference,
      source_citation, last_reviewed_on, created_at, updated_at, created_by)
    values (home, target, 'Fictional filing', 'deadline', date '2028-06-01', reviewer,
      'Example rule 1', 'Fictional handbook', date '2026-01-01', now(), now(), reviewer);

    perform set_config('request.jwt.claims', actor_claims::text, true);
    set local role authenticated;
    select r.run_id into strict run from public.create_agent_run(
      home, actor, actor_grant.id, actor_grant.updated_at, 'compliance', 'compliance_close', gen_random_uuid()) as r;
    set local role service_role;
    perform public.append_agent_run_event(home, actor, actor_grant.id, actor_grant.updated_at,
      'compliance', 'compliance_close', run, actor_claims, 1, initial_payload, 'input', envelope);
    select a.action_id into strict root_action from public.propose_obligation_closure(
      home, actor, actor_grant.id, actor_grant.updated_at, run, actor_claims, gen_random_uuid(),
      target, 1, evidence, initial_version) as a;
    reset role;
    job := opencharter_private.enqueue_agent_job(home, run, 'interactive');
    set local role service_role;
    token := (public.claim_agent_job(home) ->> 'lease_token')::uuid;
    fence := gen_random_uuid();
    owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
    perform pg_temp.deny_job_history_operations(array[home, run, job, token, owner, fence, null, null],
      'P0002', 'interactive job cannot replace a session');
    perform public.release_agent_invocation(home, run, owner, fence, null, job, token);
    perform public.finish_agent_job(home, run, job, token, 'complete');
    reset role;

    perform set_config('request.jwt.claims', jsonb_build_object(
      'role', 'authenticated', 'sub', reviewer, 'is_anonymous', false, 'session_id', review_session)::text, true);
    set local role authenticated;
    review_id := (public.review_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
      root_action) ->> 'review_id')::uuid;
    edited := public.decide_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
      root_action, review_id, 'edit', evidence, replacement_version);
    edit_decision := (edited ->> 'decision_id')::uuid;
    replacement_action := (edited ->> 'replacement_action_id')::uuid;
    review_id := (public.review_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
      replacement_action) ->> 'review_id')::uuid;
    approval_decision := (public.decide_agent_action(home, reviewer, review_grant.id, review_grant.updated_at,
      replacement_action, review_id, 'approve') ->> 'decision_id')::uuid;
    reset role;

    delete from auth.sessions where id in (actor_session, review_session);
    first_decision := case when replacement_first then approval_decision else edit_decision end;
    update opencharter_private.agent_jobs as j set available_at = clock_timestamp() - interval '1 minute'
    where j.company_id = home and j.decision_id = first_decision;
    interactive_args := format('%L,%L,%L,%L,''compliance'',''compliance_close'',%L,%L',
      home, actor, actor_grant.id, actor_grant.updated_at, run, actor_claims);

    set local role service_role;
    perform pg_temp.deny_job_history(format('select * from public.read_agent_run_events(%s,0,1)',
      interactive_args), '42501', 'original session is still required for interactive events');
    perform pg_temp.deny_job_history(format('select * from public.read_agent_run_manifest(%s,0,null,1)',
      interactive_args), '42501', 'original session is still required for the interactive manifest');
    perform pg_temp.deny_job_history(format(
      'select * from public.append_agent_run_event(%s,2,gen_random_uuid(),''checkpoint'',%L)',
      interactive_args, envelope), '42501', 'original session is still required for interactive appends');
    for turn in 1..2 loop
      claim := public.claim_agent_job(home);
      decision := (claim ->> 'decision_id')::uuid;
      perform pg_temp.assert_job_history(decision = case when turn = 1 then first_decision
        when replacement_first then edit_decision else approval_decision end, 'forced decision delivery order');
      job := (claim ->> 'job_id')::uuid;
      token := (claim ->> 'lease_token')::uuid;
      fence := gen_random_uuid();
      owner := (public.acquire_agent_invocation(home, run, fence, null, job, token) ->> 'invocation_id')::uuid;
      perform pg_temp.deny_job_history(format(
        'select * from public.reserve_sweep_model_call(%L,%L,%L,%L,%L,%L,gen_random_uuid(),1,1,1,10,10,100,100)',
        home, run, job, token, owner, fence), 'P0002', 'decision invocation cannot reserve a sweep model call');
      perform pg_temp.deny_job_history(format(
        'select * from public.settle_sweep_model_call(%L,%L,%L,%L,%L,%L,gen_random_uuid(),''uncertain'',null,null,null)',
        home, run, job, token, owner, fence), 'P0002', 'decision invocation cannot settle a sweep model call');
      action := case when decision = edit_decision then root_action else replacement_action end;
      binding := array[home, run, job, token, owner, fence, action, decision];
      invalid := binding;
      invalid[7] := case when action = root_action then replacement_action else root_action end;
      perform pg_temp.deny_job_history_operations(invalid, 'P0002', 'related action cannot substitute');
      invalid := binding;
      invalid[8] := case when decision = edit_decision then approval_decision else edit_decision end;
      perform pg_temp.deny_job_history_operations(invalid, 'P0002', 'related decision cannot substitute');
      invalid := binding;
      invalid[8] := null;
      perform pg_temp.deny_job_history_operations(invalid, 'P0002', 'exact decision is required');
      execute pg_temp.job_journal_key_sql(binding) into strict journal_key;
      perform pg_temp.assert_job_history(journal_key.company_id = home and journal_key.run_id = run
        and journal_key.wrapped_key = pg_temp.job_wrapped_key(), 'exact decision reads the existing key');
      perform pg_temp.deny_job_history(pg_temp.job_journal_key_sql(binding, pg_temp.job_wrapped_key()),
        '42501', 'a decision job cannot initialize a company key');
      foreach disallowed_purpose in array array['input', 'tool-request', 'tool-result'] loop
        perform pg_temp.deny_job_history(format(
          'select * from public.append_agent_job_event(%L,%L,%L,%L,%L,%L,%L,%L,%s,gen_random_uuid(),%L,%L)',
          home, run, job, token, owner, fence, action, decision, turn + 1, disallowed_purpose, envelope),
          '42501', 'decision cannot append ' || disallowed_purpose);
      end loop;

      select * into strict page from public.read_agent_job_events(home, run, job, token, owner, fence,
        action, decision, 0, 1);
      select * into strict manifest from public.read_agent_job_manifest(home, run, job, token, owner, fence,
        action, decision, 0, null, 100);
      perform pg_temp.assert_job_history(page.payload_id = initial_payload and page.actor_id = actor
        and manifest.committed_last_sequence = turn, 'exact decision can restore committed interactive history');
      perform public.append_agent_job_event(home, run, job, token, owner, fence, action, decision,
        turn + 1, gen_random_uuid(), case when turn = 1 then 'checkpoint' else 'output' end, envelope);

      if turn = 2 then
        reset role;
        foreach terminal_state in array array['succeeded', 'failed', 'cancelled'] loop
          update opencharter_private.agent_runs as r set status = terminal_state
          where r.company_id = home and r.id = run;
          set local role service_role;
          perform pg_temp.deny_job_history_operations(binding, 'P0002', terminal_state || ' run');
          reset role;
        end loop;
        update opencharter_private.agent_runs as r set status = 'running' where r.company_id = home and r.id = run;
        update public.memberships set role = 'member', workspace_scopes = array['compliance']
        where company_id = home and user_id = reviewer;
        set local role service_role;
        perform pg_temp.deny_job_history_operations(binding, 'P0002', 'changed approver grant');
      else
        perform public.release_agent_invocation(home, run, owner, fence, null, job, token);
        perform pg_temp.deny_job_history_operations(binding, 'P0002', 'released decision owner cannot journal');
        perform public.finish_agent_job(home, run, job, token, 'complete');
      end if;
    end loop;
    reset role;

    perform pg_temp.assert_job_history((select count(*) = 3 from opencharter_private.agent_run_events as e
      where e.company_id = home and e.run_id = run) and not exists (
        select 1 from opencharter_private.agent_action_executions as e where e.company_id = home
      ), 'journal retains one ordered set of events and executes no action');
  end loop;
end;
$$;
