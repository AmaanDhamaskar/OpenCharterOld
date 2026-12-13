-- Synthetic fixtures and simulated clock changes roll back with the suite.
create temporary table extraction_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.extraction_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.extraction_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.extraction_test') || p_label)::uuid;
$$;

create function pg_temp.extraction_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.extraction_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code and (p_message is null or sqlerrm = p_message) then return; end if;
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
end;
$$;

create function pg_temp.extraction_envelope(p_ciphertext text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', p_ciphertext);
$$;

create function pg_temp.extraction_create(p_company text, p_actor text, p_document text, p_version text,
  p_scope text default 'record', p_privileged boolean default false)
returns jsonb language sql as $$
  select public.create_vault_document(pg_temp.extraction_id(p_company), pg_temp.extraction_id(p_actor),
    pg_temp.extraction_id(p_document), pg_temp.extraction_id(p_version), p_document, 'contracts',
    p_scope, p_privileged, 'application/pdf', 1, repeat('0', 64), pg_temp.extraction_envelope('AA'));
$$;

create function pg_temp.extraction_append(p_actor text, p_version text, p_previous_version text)
returns jsonb language sql as $$
  select public.append_vault_document_version(pg_temp.extraction_id('home'), pg_temp.extraction_id(p_actor),
    pg_temp.extraction_id('alpha'), pg_temp.extraction_id(p_version), pg_temp.extraction_id(p_previous_version),
    'application/pdf', 1, repeat('0', 64), pg_temp.extraction_envelope('AA'));
$$;

create function pg_temp.extraction_fail(p_company text, p_document text, p_version text, p_attempt integer, p_code text)
returns jsonb language sql as $$
  select public.fail_document_extraction_job(pg_temp.extraction_id(p_company), pg_temp.extraction_id(p_document),
    pg_temp.extraction_id(p_version), p_attempt, p_code);
$$;

insert into auth.users (id, email)
select pg_temp.extraction_id(actor), pg_temp.extraction_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider']) as actors(actor);

insert into public.companies (id, name)
values (pg_temp.extraction_id('home'), 'Fictional extraction company'),
  (pg_temp.extraction_id('foreign'), 'Fictional other extraction company');

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.extraction_id(tenant), pg_temp.extraction_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'finance', 'finance', array['compliance']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
select pg_temp.extraction_id(tenant), pg_temp.extraction_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'
from unnest(array['home', 'foreign']) as tenants(tenant);

-- The normal T05 write entry points schedule inside their own transaction and are safe to replay.
do $$
declare
  home uuid := pg_temp.extraction_id('home');
  foreign_company uuid := pg_temp.extraction_id('foreign');
  first_version uuid := pg_temp.extraction_id('alpha-v1');
  second_version uuid := pg_temp.extraction_id('alpha-v2');
  original_receipt jsonb;
  append_receipt jsonb;
begin
  set local role service_role;
  original_receipt := pg_temp.extraction_create('home', 'admin', 'alpha', 'alpha-v1');
  append_receipt := pg_temp.extraction_append('member', 'alpha-v2', 'alpha-v1');
  perform pg_temp.extraction_require(pg_temp.extraction_create('home', 'admin', 'alpha', 'alpha-v1') = original_receipt,
    'create replay returns the committed version');
  perform pg_temp.extraction_require(pg_temp.extraction_append('member', 'alpha-v2', 'alpha-v1') = append_receipt,
    'append replay returns the committed version');
  perform pg_temp.extraction_create('home', 'counsel', 'hidden', 'hidden-v1', 'legal', true);
  perform pg_temp.extraction_create('foreign', 'foreign-admin', 'foreign-doc', 'foreign-v1');
  begin
    perform pg_temp.extraction_create('home', 'admin', 'rollback', 'rollback-v1');
    raise exception 'Simulated rollback' using errcode = 'ZT011';
  exception when sqlstate 'ZT011' then null;
  end;
  reset role;

  perform pg_temp.extraction_require((select count(*) = 2 from public.document_extraction_jobs
    where company_id = home and document_id = pg_temp.extraction_id('alpha') and status = 'queued' and attempt = 0
  ), 'one queue row per committed version after both replays');
  perform pg_temp.extraction_require((select created_by = pg_temp.extraction_id('member') from public.document_extraction_jobs
    where company_id = home and document_version_id = second_version), 'job stores version author rather than document author');
  perform pg_temp.extraction_require(not exists (select 1 from public.document_extraction_jobs
    where company_id = home and document_version_id in (pg_temp.extraction_id('hidden-v1'), pg_temp.extraction_id('rollback-v1'))
  ), 'privileged and rolled back versions have no jobs');
  perform pg_temp.extraction_require((select count(*) = 1 from public.document_extraction_jobs
    where company_id = foreign_company), 'foreign job has its own company identity');
  update public.document_extraction_jobs set available_at = clock_timestamp() - interval '1 day'
    where company_id = home and document_version_id = first_version;
end;
$$;

-- No application role has direct table access. Worker RPCs are the only public entry points.
do $$
declare
  subject text;
  operation text;
  protected_operations text[] := array[
    'select * from public.document_extraction_jobs',
    'insert into public.document_extraction_jobs default values',
    'update public.document_extraction_jobs set status = ''succeeded''',
    'delete from public.document_extraction_jobs',
    'truncate public.document_extraction_jobs'
  ];
  protected_functions text[] := array[
    'select public.claim_document_extraction_job(pg_temp.extraction_id(''home''))',
    'select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 1, ''invalid_source'')',
    'select opencharter_private.lock_document_extraction_attempt(null, null, null, null)',
    'select opencharter_private.lock_extraction_source_authority(null)'
  ];
begin
  perform pg_temp.extraction_require((select relrowsecurity from pg_class where oid = 'public.document_extraction_jobs'::regclass),
    'jobs have RLS enabled');
  perform pg_temp.extraction_require((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'document_extraction_jobs'), 'all four RLS operation policies exist');

  foreach subject in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider', 'service_role'] loop
    perform set_config('request.jwt.claim.sub', case when subject in ('anon', 'service_role') then ''
      else pg_temp.extraction_id(subject)::text end, true);
    execute format('set local role %I', case when subject in ('anon', 'service_role') then subject else 'authenticated' end);
    foreach operation in array protected_operations loop
      perform pg_temp.extraction_denied(operation, '42501', subject || ' is denied direct queue access');
    end loop;
    foreach operation in array case when subject = 'service_role' then protected_functions[3:4] else protected_functions end loop
      perform pg_temp.extraction_denied(operation, '42501', subject || ' is denied the restricted function');
    end loop;
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Reach RLS independently of table grants. Roll back the test-only access and fixture changes
-- in a subtransaction even when all assertions pass.
do $$
declare
  subject text;
  database_role text;
  job_count bigint;
  affected bigint;
  insert_job text := 'insert into public.document_extraction_jobs (company_id, document_id, document_version_id, created_by)
    values (pg_temp.extraction_id(''home''), pg_temp.extraction_id(''alpha''),
      pg_temp.extraction_id(''alpha-v2''), pg_temp.extraction_id(''member''))';
  update_job text := 'update public.document_extraction_jobs set updated_at = clock_timestamp()
    where company_id = pg_temp.extraction_id(''home'') and document_version_id = pg_temp.extraction_id(''alpha-v1'')';
  rls_error text := 'new row violates row-level security policy for table "document_extraction_jobs"';
begin
  -- service_role bypasses RLS and remains covered by the grant denials above.
  grant select, insert, update, delete on public.document_extraction_jobs to anon, authenticated;
  -- The insert must have a valid, unqueued source and pass the identity trigger before reaching RLS.
  delete from public.document_extraction_jobs
    where company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v2');
  grant select (company_id, id, privileged) on public.documents to anon;
  create policy extraction_test_source_read on public.documents for select to anon, authenticated
    using (company_id = pg_temp.extraction_id('home') and id = pg_temp.extraction_id('alpha'));

  foreach subject in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider'] loop
    begin
      database_role := case when subject = 'anon' then 'anon' else 'authenticated' end;
      perform set_config('request.jwt.claim.sub', case when subject = 'anon' then ''
        else pg_temp.extraction_id(subject)::text end, true);
      execute format('set local role %I', database_role);
      select count(*) into job_count from public.document_extraction_jobs
        where (company_id, document_version_id) in (
          (pg_temp.extraction_id('home'), pg_temp.extraction_id('alpha-v1')),
          (pg_temp.extraction_id('foreign'), pg_temp.extraction_id('foreign-v1'))
        );
      perform pg_temp.extraction_require(job_count = 0, subject || ': SELECT policy hides both jobs');
      perform pg_temp.extraction_denied(insert_job, '42501', subject || ': INSERT policy rejects valid job', rls_error);
      reset role;

      -- A WHERE clause also needs a SELECT policy. Expose only the target job so the production
      -- SELECT denial cannot mask a permissive UPDATE USING or DELETE policy.
      create policy extraction_test_job_read on public.document_extraction_jobs for select to anon, authenticated
        using (company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v1'));
      -- Permit the changed row so the production WITH CHECK cannot mask a permissive USING predicate.
      create policy extraction_test_job_update on public.document_extraction_jobs for update to anon, authenticated
        using (false)
        with check (company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v1'));
      execute format('set local role %I', database_role);
      execute update_job;
      get diagnostics affected = row_count;
      perform pg_temp.extraction_require(affected = 0, subject || ': UPDATE policy hides the target job');
      delete from public.document_extraction_jobs
        where company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v1');
      get diagnostics affected = row_count;
      perform pg_temp.extraction_require(affected = 0, subject || ': DELETE policy hides the target job');
      reset role;

      -- Now expose the target to UPDATE so the production WITH CHECK is exercised separately.
      alter policy extraction_test_job_update on public.document_extraction_jobs
        using (company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v1'))
        with check (false);
      execute format('set local role %I', database_role);
      perform pg_temp.extraction_denied(update_job, '42501', subject || ': UPDATE check rejects changed job', rls_error);
      raise exception using errcode = 'ZT012';
    exception when sqlstate 'ZT012' then null;
    end;
  end loop;
  raise exception using errcode = 'ZT012';
exception when sqlstate 'ZT012' then null;
end;
$$;

-- Claim the exact versions, fence stale attempts and bound explicit retries.
do $$
declare
  home uuid := pg_temp.extraction_id('home');
  foreign_company uuid := pg_temp.extraction_id('foreign');
  first_version uuid := pg_temp.extraction_id('alpha-v1');
  second_version uuid := pg_temp.extraction_id('alpha-v2');
  claim jsonb;
  settlement jsonb;
  started_at timestamptz := clock_timestamp();
  unavailable text := 'Extraction attempt unavailable';
begin
  set local role service_role;
  perform pg_temp.extraction_denied('select public.claim_document_extraction_job(null)', '22023', 'missing company');
  perform pg_temp.extraction_require(public.claim_document_extraction_job(pg_temp.extraction_id('unknown')) is null,
    'unknown company cannot claim another company job');
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.extraction_require(claim = jsonb_build_object(
    'company_id', home, 'document_id', pg_temp.extraction_id('alpha'), 'document_version_id', first_version,
    'actor_id', pg_temp.extraction_id('admin'), 'attempt', 1, 'lease_expires_at', claim -> 'lease_expires_at'
  ) and (claim ->> 'lease_expires_at')::timestamptz between started_at + interval '120 seconds'
    and clock_timestamp() + interval '120 seconds', 'claim returns only the exact identity, attempt and lease');
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.extraction_require(claim ->> 'document_version_id' = second_version::text
    and claim ->> 'actor_id' = pg_temp.extraction_id('member')::text, 'eligible second version is independent of the first lease');
  perform pg_temp.extraction_require(public.claim_document_extraction_job(home) is null,
    'an active lease, privileged version and foreign job cannot be claimed');
  claim := public.claim_document_extraction_job(foreign_company);
  perform pg_temp.extraction_require(claim ->> 'document_version_id' = pg_temp.extraction_id('foreign-v1')::text,
    'foreign job remains claimable by a worker polling its own company');

  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''foreign'', ''alpha'', ''alpha-v1'', 1, ''processing_failed'')',
    'P0002', 'wrong company', unavailable);
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''hidden'', ''alpha-v1'', 1, ''processing_failed'')',
    'P0002', 'wrong document', unavailable);
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''unknown'', 1, ''processing_failed'')',
    'P0002', 'wrong version', unavailable);
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''hidden'', ''hidden-v1'', 1, ''processing_failed'')',
    'P0002', 'privileged version cannot be settled', unavailable);
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 0, ''processing_failed'')',
    '22023', 'invalid attempt');
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 1, ''lease_expired'')',
    '22023', 'reserved error code');
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 1, ''unexpected fixture message'')',
    '22023', 'arbitrary error is not stored or echoed', 'Invalid extraction error code');

  settlement := pg_temp.extraction_fail('home', 'alpha', 'alpha-v2', 1, 'invalid_source');
  perform pg_temp.extraction_require(settlement = jsonb_build_object('status', 'failed', 'available_at', null,
    'finished_at', settlement -> 'finished_at', 'last_error_code', 'invalid_source')
    and settlement ->> 'finished_at' is not null, 'permanent failures settle immediately with one fixed code');
  settlement := pg_temp.extraction_fail('home', 'alpha', 'alpha-v1', 1, 'conversion_failed');
  perform pg_temp.extraction_require(settlement = jsonb_build_object('status', 'queued', 'available_at', settlement -> 'available_at',
    'finished_at', null, 'last_error_code', 'conversion_failed'), 'retryable failure clears the lease and returns queue status');
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 1, ''conversion_failed'')',
    'P0002', 'replayed failure cannot change the queued attempt', unavailable);
  perform pg_temp.extraction_require(public.claim_document_extraction_job(home) is null, 'retry is not claimable before its delay');
  reset role;
  perform pg_temp.extraction_require((select available_at = updated_at + interval '30 seconds' and lease_expires_at is null
    from public.document_extraction_jobs where company_id = home and document_version_id = first_version), 'initial backoff is 30 seconds');
  update public.document_extraction_jobs set available_at = clock_timestamp()
    where company_id = home and document_version_id = first_version;

  set local role service_role;
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.extraction_require(claim ->> 'document_version_id' = first_version::text and claim ->> 'attempt' = '2',
    'retry keeps the same version and advances generation');
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v1'', 1, ''processing_failed'')',
    'P0002', 'prior generation cannot settle the newer lease', unavailable);
  perform pg_temp.extraction_fail('home', 'alpha', 'alpha-v1', 2, 'processing_failed');
  reset role;
  perform pg_temp.extraction_require((select available_at = updated_at + interval '60 seconds' and lease_expires_at is null
    from public.document_extraction_jobs where company_id = home and document_version_id = first_version), 'second backoff is 60 seconds');
  update public.document_extraction_jobs set available_at = clock_timestamp()
    where company_id = home and document_version_id = first_version;

  set local role service_role;
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.extraction_require(claim ->> 'attempt' = '3', 'third attempt may run');
  settlement := pg_temp.extraction_fail('home', 'alpha', 'alpha-v1', 3, 'processing_failed');
  perform pg_temp.extraction_require(settlement ->> 'status' = 'failed' and settlement ->> 'last_error_code' = 'processing_failed',
    'last retryable failure is terminal');
  perform pg_temp.extraction_require(pg_temp.extraction_append('member', 'alpha-v2', 'alpha-v1') ->> 'document_version_id' = second_version::text
    and public.claim_document_extraction_job(home) is null, 'idempotent upload replay cannot reset settled work');
  reset role;
end;
$$;

-- A crashed worker cannot settle after expiration. Polling eventually settles the third crash.
do $$
declare
  home uuid := pg_temp.extraction_id('home');
  version uuid := pg_temp.extraction_id('alpha-v3');
  claim jsonb;
begin
  set local role service_role;
  perform pg_temp.extraction_append('admin', 'alpha-v3', 'alpha-v2');
  reset role;

  for generation in 1..3 loop
    set local role service_role;
    claim := public.claim_document_extraction_job(home);
    perform pg_temp.extraction_require(claim ->> 'attempt' = generation::text and claim ->> 'document_version_id' = version::text,
      'initial claim and each recovered lease advance the generation');
    reset role;
    update public.document_extraction_jobs set lease_expires_at = clock_timestamp() - interval '1 second'
      where company_id = home and document_version_id = version;
    set local role service_role;
    perform pg_temp.extraction_denied(format('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v3'', %s, ''processing_failed'')', generation),
      'P0002', 'the expired lease is unusable even before another worker polls', 'Extraction attempt unavailable');
    reset role;
  end loop;

  set local role service_role;
  perform pg_temp.extraction_require(public.claim_document_extraction_job(home) is null, 'a third crash returns no new lease');
  reset role;
  perform pg_temp.extraction_require((select status = 'failed' and attempt = 3 and finished_at is not null
    and lease_expires_at is null and last_error_code = 'lease_expired'
    from public.document_extraction_jobs where company_id = home and document_version_id = version),
    'poll settles exhausted crashed work as a terminal failure');
end;
$$;

-- Jobs retain the original actor even across revocations, and losing visibility prevents handling.
do $$
declare
  home uuid := pg_temp.extraction_id('home');
  member_id uuid := pg_temp.extraction_id('member');
  counsel_id uuid := pg_temp.extraction_id('counsel');
  active_version uuid := pg_temp.extraction_id('alpha-v4');
  revoked_version uuid := pg_temp.extraction_id('legal-v1');
  version uuid;
  claim jsonb;
  subject record;
begin
  set local role service_role;
  perform pg_temp.extraction_append('member', 'alpha-v4', 'alpha-v3');
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.extraction_require(claim ->> 'actor_id' = member_id::text and claim ->> 'document_version_id' = active_version::text,
    'member can claim a Record job while authorized');
  perform pg_temp.extraction_create('home', 'counsel', 'legal', 'legal-v1', 'legal');
  reset role;

  update public.memberships set workspace_scopes = array[]::text[] where company_id = home and user_id = member_id;
  delete from public.memberships where company_id = home and user_id = counsel_id;
  set local role service_role;
  perform pg_temp.extraction_denied('select pg_temp.extraction_fail(''home'', ''alpha'', ''alpha-v4'', 1, ''invalid_source'')',
    'P0002', 'scope must remain current during settlement', 'Extraction attempt unavailable');
  reset role;
  update public.document_extraction_jobs set lease_expires_at = clock_timestamp() - interval '1 day'
    where company_id = home and document_version_id = active_version;

  set local role service_role;
  for subject in select * from (values ('finance', 'compliance'), ('advisor', 'fundraising')) as subjects(actor, scope) loop
    version := pg_temp.extraction_id(subject.actor || '-v1');
    perform pg_temp.extraction_create('home', subject.actor, subject.actor, subject.actor || '-v1', subject.scope);
    claim := public.claim_document_extraction_job(home);
    perform pg_temp.extraction_require(claim ->> 'document_version_id' = version::text and claim ->> 'attempt' = '1'
      and claim ->> 'actor_id' = pg_temp.extraction_id(subject.actor)::text,
      'poll skips revoked sources and accepts the ' || subject.actor || ' current scope');
    perform pg_temp.extraction_fail('home', subject.actor, subject.actor || '-v1', 1, 'unsupported_format');
  end loop;
  reset role;

  perform pg_temp.extraction_require((select status = 'failed' and attempt = 1 and created_by = member_id
    and last_error_code = 'source_unavailable' from public.document_extraction_jobs
    where company_id = home and document_version_id = active_version), 'revoked scope denies lease recovery');
  perform pg_temp.extraction_require((select status = 'failed' and attempt = 0 and created_by = counsel_id
    and last_error_code = 'source_unavailable' from public.document_extraction_jobs
    where company_id = home and document_version_id = revoked_version), 'removed member gets no first attempt');
end;
$$;

-- Even a caller with table access cannot create a privileged or misbound job or retarget an existing job.
do $$
declare
  fixture record;
  insert_sql text := 'insert into public.document_extraction_jobs (company_id, document_id, document_version_id, created_by)
    values (pg_temp.extraction_id(%L), pg_temp.extraction_id(%L), pg_temp.extraction_id(%L), pg_temp.extraction_id(%L))';
begin
  perform pg_temp.extraction_denied('update public.document_extraction_jobs set created_by = pg_temp.extraction_id(''member'')
    where company_id = pg_temp.extraction_id(''home'') and document_version_id = pg_temp.extraction_id(''alpha-v1'')',
    '23514', 'job identity cannot change', 'Extraction job identity is immutable');
  -- Avoid masking a foreign key violation with the uniqueness check for the existing job.
  delete from public.document_extraction_jobs
    where company_id = pg_temp.extraction_id('home') and document_version_id = pg_temp.extraction_id('alpha-v1');
  for fixture in select * from (values
    ('foreign', 'foreign-doc', 'alpha-v1', 'foreign-admin'),
    ('home', 'finance', 'alpha-v1', 'admin'),
    ('home', 'alpha', 'alpha-v1', 'member'),
    ('home', 'alpha', 'unknown', 'admin'),
    ('home', 'hidden', 'hidden-v1', 'counsel')
  ) as fixtures(tenant, document, version, actor) loop
    perform pg_temp.extraction_denied(format(insert_sql, fixture.tenant, fixture.document, fixture.version, fixture.actor),
      '23503', 'privileged or mismatched source cannot be inserted');
  end loop;
end;
$$;
