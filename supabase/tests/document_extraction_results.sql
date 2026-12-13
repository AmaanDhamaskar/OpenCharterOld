-- Synthetic sources and failure injection roll back with the database suite.
create temporary table extraction_result_test_marker (unused boolean);
do $$ begin
  perform set_config('opencharter.extraction_result_test', gen_random_uuid()::text, true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{}', true);
end; $$;

create function pg_temp.result_id(p_label text)
returns uuid language sql stable as $$
  select md5(current_setting('opencharter.extraction_result_test') || p_label)::uuid;
$$;

create function pg_temp.result_require(p_condition boolean, p_label text)
returns void language plpgsql as $$
begin
  if p_condition is distinct from true then raise exception 'Failed: %', p_label; end if;
end;
$$;

create function pg_temp.result_denied(p_sql text, p_code text, p_label text, p_message text default null)
returns void language plpgsql as $$
declare
  error_detail text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics error_detail = pg_exception_detail;
    if sqlstate = p_code and (p_message is null or sqlerrm = p_message) then
      if p_message is not null then
        perform pg_temp.result_require(error_detail = '', p_label || ' has no error detail');
      end if;
      return;
    end if;
    raise exception 'Failed: % (expected SQLSTATE %, got %)', p_label, p_code, sqlstate;
  end;
  raise exception 'Failed: % (expected SQLSTATE %)', p_label, p_code;
end;
$$;

-- Format fixtures exercise SQL framing. Authentication and decryption belong to the worker.
create function pg_temp.result_envelope(p_ciphertext text)
returns jsonb language sql immutable as $$
  select jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16), 'tag', repeat('A', 22), 'ciphertext', p_ciphertext);
$$;

create function pg_temp.result_read(p_company text, p_document text, p_version text, p_attempt integer)
returns jsonb language sql as $$
  select public.read_document_extraction_source(pg_temp.result_id(p_company), pg_temp.result_id(p_document),
    pg_temp.result_id(p_version), p_attempt);
$$;

create function pg_temp.result_complete(
  p_company text, p_document text, p_version text, p_attempt integer,
  p_text_status text default 'text', p_page_count integer default 2, p_proposal_count integer default 1,
  p_text jsonb default pg_temp.result_envelope(repeat('A', 40)),
  p_suggestions jsonb default pg_temp.result_envelope(repeat('A', 44)),
  p_pdf jsonb default null
)
returns jsonb language sql as $$
  select public.complete_document_extraction_job(pg_temp.result_id(p_company), pg_temp.result_id(p_document),
    pg_temp.result_id(p_version), p_attempt, p_text_status, p_page_count, p_proposal_count, p_text, p_suggestions, p_pdf);
$$;

create function pg_temp.result_attempt_denied(
  p_company text, p_document text, p_version text, p_attempt integer, p_label text
)
returns void language plpgsql as $$
begin
  perform pg_temp.result_denied(format('select pg_temp.result_read(%L, %L, %L, %L)', p_company, p_document, p_version, p_attempt),
    'P0002', p_label || ' source read', 'Extraction attempt unavailable');
  perform pg_temp.result_denied(format('select pg_temp.result_complete(%L, %L, %L, %L)', p_company, p_document, p_version, p_attempt),
    'P0002', p_label || ' completion', 'Extraction attempt unavailable');
end;
$$;

insert into auth.users (id, email)
select pg_temp.result_id(actor), pg_temp.result_id(actor)::text || '@example.test'
from unnest(array['admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider']) as actors(actor);

insert into public.companies (id, name)
values (pg_temp.result_id('home'), 'Fictional result company'), (pg_temp.result_id('foreign'), 'Other fictional result company');

insert into public.memberships (company_id, user_id, role, workspace_scopes)
select pg_temp.result_id(tenant), pg_temp.result_id(actor), role, scopes
from (values
  ('home', 'admin', 'admin', array[]::text[]),
  ('home', 'member', 'member', array['record']),
  ('home', 'counsel', 'counsel', array['legal']),
  ('home', 'finance', 'finance', array['compliance']),
  ('home', 'advisor', 'advisor', array['fundraising']),
  ('foreign', 'foreign-admin', 'admin', array[]::text[])
) as memberships(tenant, actor, role, scopes);

insert into public.company_keys (company_id, wrapped_key)
select pg_temp.result_id(tenant), pg_temp.result_envelope(repeat('A', 43)) || '{"masterKeyVersion":1}'
from unnest(array['home', 'foreign']) as tenants(tenant);

set local role service_role;
do $$
begin
  perform public.create_vault_document(pg_temp.result_id(tenant), pg_temp.result_id(actor),
    pg_temp.result_id(document), pg_temp.result_id(version), 'Synthetic agreement', 'contracts', scope, privileged,
    media_type, 1, repeat('0', 64), pg_temp.result_envelope('AA'))
  from (values
    ('home', 'admin', 'agreement', 'v1', 'record', false, 'application/pdf'),
    ('home', 'counsel', 'word', 'word-v1', 'legal', false, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    ('home', 'admin', 'slides', 'slides-v1', 'record', false, 'application/vnd.openxmlformats-officedocument.presentationml.presentation'),
    ('home', 'member', 'retry', 'retry-v1', 'record', false, 'application/pdf'),
    ('home', 'member', 'failed', 'failed-v1', 'record', false, 'application/pdf'),
    ('home', 'admin', 'unknown', 'unknown-v1', 'record', false, 'application/octet-stream'),
    ('home', 'counsel', 'privileged', 'privileged-v1', 'legal', true, 'application/pdf'),
    ('foreign', 'foreign-admin', 'foreign-doc', 'foreign-v1', 'record', false, 'application/pdf')
  ) as sources(tenant, actor, document, version, scope, privileged, media_type);
  perform public.append_vault_document_version(pg_temp.result_id('home'), pg_temp.result_id('member'),
    pg_temp.result_id('agreement'), pg_temp.result_id('v2'), pg_temp.result_id('v1'),
    'application/pdf', 1, repeat('1', 64), pg_temp.result_envelope('AQ'));
end;
$$;
reset role;

-- Neither procedure can substitute a company, actor, version or attempt. A privileged
-- version remains inaccessible even though its uploader is authorized to download it.
do $$
declare
  claim jsonb;
  expected jsonb;
  receipt jsonb;
  home uuid := pg_temp.result_id('home');
  agreement uuid := pg_temp.result_id('agreement');
  v2 uuid := pg_temp.result_id('v2');
begin
  set local role service_role;
  perform pg_temp.result_attempt_denied('home', 'agreement', 'v2', 1, 'unclaimed version');
  for index in 1..7 loop
    claim := public.claim_document_extraction_job(home);
    perform pg_temp.result_require(claim ->> 'attempt' = '1', 'each eligible home job is leased');
  end loop;
  perform pg_temp.result_require(public.claim_document_extraction_job(home) is null, 'privileged version gets no lease');
  perform public.claim_document_extraction_job(pg_temp.result_id('foreign'));
  perform pg_temp.result_attempt_denied('foreign', 'agreement', 'v2', 1, 'foreign company paired with home IDs');
  perform pg_temp.result_attempt_denied('home', 'foreign-doc', 'foreign-v1', 1, 'home company paired with foreign IDs');
  perform pg_temp.result_attempt_denied('home', 'word', 'v2', 1, 'wrong document for leased version');
  perform pg_temp.result_attempt_denied('home', 'agreement', 'unknown-version', 1, 'unknown version');
  perform pg_temp.result_attempt_denied('home', 'agreement', 'v2', 2, 'wrong attempt');
  perform pg_temp.result_attempt_denied('home', 'privileged', 'privileged-v1', 1, 'privileged source');
  perform pg_temp.result_denied('select pg_temp.result_read(''home'', ''agreement'', ''v2'', 0)', '22023', 'invalid read attempt');
  perform pg_temp.result_denied('select pg_temp.result_complete(null, ''agreement'', ''v2'', 1)', '22023', 'missing completion company');
  reset role;

  update public.memberships set workspace_scopes = array[]::text[]
    where company_id = home and user_id = pg_temp.result_id('member');
  perform set_config('request.jwt.claim.sub', pg_temp.result_id('admin')::text, true);
  set local role service_role;
  perform pg_temp.result_attempt_denied('home', 'agreement', 'v2', 1, 'original uploader scope revoked despite admin JWT');
  reset role;
  perform set_config('request.jwt.claim.sub', '', true);
  update public.memberships set workspace_scopes = array['record']
    where company_id = home and user_id = pg_temp.result_id('member');
  begin
    delete from public.memberships where company_id = home and user_id = pg_temp.result_id('counsel');
    set local role service_role;
    perform pg_temp.result_attempt_denied('home', 'word', 'word-v1', 1, 'original uploader membership removed');
    raise exception using errcode = 'ZT381';
  exception when sqlstate 'ZT381' then null;
  end;

  perform pg_temp.result_require(not exists (select 1 from public.audit_log where company_id = home
    and action = 'vault.document.read'), 'rejected source reads add no audit rows');
  perform pg_temp.result_require(not exists (select 1 from public.document_extraction_results where company_id = home),
    'rejected completions add no results');

  select opencharter_private.vault_version_receipt(v) || jsonb_build_object(
    'content_sha256', v.content_sha256, 'encrypted_payload', v.encrypted_payload, 'wrapped_key', k.wrapped_key
  ) into expected from public.document_versions v join public.company_keys k using (company_id)
  where v.company_id = home and v.document_id = agreement and v.id = v2;
  set local role service_role;
  receipt := pg_temp.result_read('home', 'agreement', 'v2', 1);
  perform pg_temp.result_require(receipt = expected and receipt ->> 'created_by' = pg_temp.result_id('member')::text,
    'source receipt has exactly the T34 fields for the stored v2 uploader');
  perform pg_temp.result_require(pg_temp.result_read('home', 'agreement', 'v1', 1) ->> 'content_sha256' = repeat('0', 64),
    'leased historical version returns its own digest');
  reset role;
  perform pg_temp.result_require((select count(*) = 1 from public.audit_log where company_id = home
    and action = 'vault.document.read' and resource_type = 'document' and resource_id = agreement
    and created_by = pg_temp.result_id('member') and details = jsonb_build_object(
      'document_version_id', v2, 'purpose', 'extraction', 'attempt', 1
    )), 'audited read records only original actor, exact version, purpose and attempt');
  perform pg_temp.result_require((select count(*) = 2 from public.audit_log where company_id = home
    and action = 'vault.document.read'), 'one audit per released receipt');
end;
$$;

-- Refuse release when the audit insert writes no row and roll back audits with the caller.
create function pg_temp.reject_result_read_audit()
returns trigger language plpgsql as $$
begin
  if new.company_id = pg_temp.result_id('home') and new.resource_id = pg_temp.result_id('retry')
    and new.action = 'vault.document.read' then return null; end if;
  return new;
end;
$$;

create trigger test_reject_result_read_audit before insert on public.audit_log
  for each row execute function pg_temp.reject_result_read_audit();
set local role service_role;
select pg_temp.result_denied('select pg_temp.result_read(''home'', ''retry'', ''retry-v1'', 1)',
  'P0001', 'audit write failure blocks source receipt', 'Vault access audit unavailable');
reset role;
drop trigger test_reject_result_read_audit on public.audit_log;

do $$
begin
  begin
    set local role service_role;
    perform pg_temp.result_require(pg_temp.result_read('home', 'retry', 'retry-v1', 1) is not null, 'retry source read can succeed');
    raise exception using errcode = 'ZT381';
  exception when sqlstate 'ZT381' then null;
  end;
  perform pg_temp.result_require(not exists (select 1 from public.audit_log where company_id = pg_temp.result_id('home')
    and resource_id = pg_temp.result_id('retry') and action = 'vault.document.read'), 'failed or rolled-back audit leaves no row');
end;
$$;

-- Test bad framing in each derivative, out-of-range metadata and the codec limits.
do $$
declare
  bad jsonb;
  envelope jsonb := pg_temp.result_envelope(repeat('A', 40));
  error_message text := 'Invalid extraction result metadata or envelope';
begin
  set local role service_role;
  foreach bad in array array[
    null::jsonb, 'null'::jsonb, '[]'::jsonb, '"plaintext"'::jsonb, '{}'::jsonb,
    envelope - 'tag', envelope || '{"extra":"synthetic plaintext"}', envelope || '{"formatVersion":2}',
    envelope || '{"formatVersion":"1"}', envelope || '{"nonce":"AAA"}',
    envelope || '{"nonce":"AAAAAAAAAAAAAAA/"}', envelope || '{"tag":"AAAAAAAAAAAAAAAAAAAAAB"}',
    envelope || '{"ciphertext":12}', pg_temp.result_envelope('AAAA='), pg_temp.result_envelope('AAAAA'),
    pg_temp.result_envelope('AAAABB'), pg_temp.result_envelope('AAAADDD'), pg_temp.result_envelope('AA'),
    pg_temp.result_envelope(repeat('A', 11184812))
  ] loop
    -- Using a bind value avoids interpolating the large synthetic fixtures into diagnostics.
    begin
      perform pg_temp.result_complete('home', 'agreement', 'v1', 1, p_text => bad);
      raise exception 'Malformed text envelope accepted';
    exception when sqlstate '22023' then
      perform pg_temp.result_require(sqlerrm = error_message, 'malformed envelope uses fixed error');
    end;
  end loop;
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_page_count => 0)',
    '22023', 'zero pages', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_page_count => 257)',
    '22023', 'too many pages', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_proposal_count => -1)',
    '22023', 'negative proposals', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_proposal_count => 129)',
    '22023', 'too many proposals', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_text_status => ''blank'')',
    '22023', 'unknown text status', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_text_status => ''scanned'')',
    '22023', 'scanned with proposals', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_proposal_count => 0)',
    '22023', 'zero proposals requires a two-byte encrypted empty array', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_suggestions => null)',
    '22023', 'missing suggestions envelope', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_suggestions => pg_temp.result_envelope(''AAA''))',
    '22023', 'two-byte suggestions envelope cannot have nonzero proposal count', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_pdf => pg_temp.result_envelope(''AA''))',
    '22023', 'PDF source forbids an extra derivative', 'Invalid extraction derivative set');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''word'', ''word-v1'', 1)',
    '22023', 'Office source requires a canonical PDF', 'Invalid extraction derivative set');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''word'', ''word-v1'', 1, p_pdf => ''null''::jsonb)',
    '22023', 'JSON null is not a PDF envelope', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''word'', ''word-v1'', 1, p_pdf => pg_temp.result_envelope(''''))',
    '22023', 'zero-byte canonical PDF', error_message);
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''unknown'', ''unknown-v1'', 1)',
    '22023', 'unsupported immutable media type cannot publish', 'Invalid extraction derivative set');
  reset role;
  perform pg_temp.result_require(not exists (select 1 from public.document_extraction_results where company_id = pg_temp.result_id('home')),
    'failed validation leaves no partial result');
  perform pg_temp.result_require((select count(*) = 7 from public.document_extraction_jobs where company_id = pg_temp.result_id('home')
    and status = 'running' and attempt = 1), 'validation failures preserve all active jobs');
end;
$$;

-- Simulate time passing after the insert. The final lease check must roll back that insert.
create function pg_temp.expire_stored_result_lease()
returns trigger language plpgsql as $$
begin
  update public.document_extraction_jobs set lease_expires_at = clock_timestamp() - interval '1 second'
    where company_id = new.company_id and document_version_id = new.document_version_id;
  return null;
end;
$$;

create trigger test_expire_stored_result_lease after insert on public.document_extraction_results
  for each row execute function pg_temp.expire_stored_result_lease();
set local role service_role;
select pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1)',
  'P0002', 'lease expires during result insertion', 'Extraction attempt unavailable');
reset role;
drop trigger test_expire_stored_result_lease on public.document_extraction_results;

-- Fail late, after both the result and the successful transition are visible to the write transaction.
create function pg_temp.reject_result_event()
returns trigger language plpgsql as $$
begin
  if new.company_id = pg_temp.result_id('home') and new.kind = 'vault.document.extraction_completed' then
    perform pg_temp.result_require(exists (select 1 from public.document_extraction_results r
      join public.document_extraction_jobs j using (company_id, document_id, document_version_id)
      where r.company_id = new.company_id and r.document_version_id = pg_temp.result_id('v1') and j.status = 'succeeded'),
      'late failure occurs after result and success writes');
    return null;
  end if;
  return new;
end;
$$;

create trigger test_reject_result_event before insert on public.events
  for each row execute function pg_temp.reject_result_event();
set local role service_role;
select pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1)',
  'P0001', 'event insert is part of the result transaction', 'Extraction event unavailable');
reset role;
drop trigger test_reject_result_event on public.events;

select pg_temp.result_require(not exists (select 1 from public.document_extraction_results where company_id = pg_temp.result_id('home')),
  'both partial failures rolled back their result inserts');
select pg_temp.result_require((select status = 'running' and lease_expires_at > clock_timestamp() and finished_at is null
  from public.document_extraction_jobs where company_id = pg_temp.result_id('home') and document_version_id = pg_temp.result_id('v1')),
  'both partial failures rolled back job changes');

-- Assert exact receipts, ciphertext-only storage, immutable replays and current authority.
do $$
declare
  home uuid := pg_temp.result_id('home');
  v1 uuid := pg_temp.result_id('v1');
  v2 uuid := pg_temp.result_id('v2');
  first_receipt jsonb;
  empty_receipt jsonb;
  office_receipt jsonb;
  first_finished timestamptz;
  event_after jsonb;
  max_envelope jsonb := pg_temp.result_envelope(repeat('A', 11184811));
begin
  set local role service_role;
  first_receipt := pg_temp.result_complete('home', 'agreement', 'v1', 1);
  perform pg_temp.result_require(first_receipt = pg_temp.result_complete('home', 'agreement', 'v1', 1),
    'identical replay returns original receipt');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1, p_page_count => 3)',
    '23505', 'changed replay metadata', 'Extraction result conflict');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1,
    p_text => pg_temp.result_envelope(''BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA''))',
    '23505', 'changed replay ciphertext', 'Extraction result conflict');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 2)',
    'P0002', 'replay from wrong attempt', 'Extraction attempt unavailable');
  perform pg_temp.result_denied('select pg_temp.result_read(''home'', ''agreement'', ''v1'', 1)',
    'P0002', 'source read after success has no active lease', 'Extraction attempt unavailable');
  empty_receipt := pg_temp.result_complete('home', 'agreement', 'v2', 1, p_page_count => 1, p_proposal_count => 0,
    p_suggestions => pg_temp.result_envelope('AAA'));
  perform pg_temp.result_require(empty_receipt @> '{"text_status":"text","proposal_count":0,"has_pdf":false}',
    'readable pages can have an explicitly empty proposal array');
  office_receipt := pg_temp.result_complete('home', 'word', 'word-v1', 1, p_page_count => 256, p_proposal_count => 128,
    p_text => max_envelope, p_suggestions => max_envelope, p_pdf => max_envelope);
  perform pg_temp.result_require(office_receipt @> '{"page_count":256,"proposal_count":128,"has_pdf":true}',
    'three maximum-size envelopes are accepted together');
  office_receipt := pg_temp.result_complete('home', 'slides', 'slides-v1', 1, p_text_status => 'scanned', p_proposal_count => 0,
    p_suggestions => pg_temp.result_envelope('AAA'), p_pdf => pg_temp.result_envelope('AA'));
  perform pg_temp.result_require(office_receipt @> '{"text_status":"scanned","page_count":2,"proposal_count":0,"has_pdf":true}',
    'scanned Office sources retain numbered page count, encrypted empty suggestions and canonical PDF');
  perform pg_temp.result_complete('foreign', 'foreign-doc', 'foreign-v1', 1);
  reset role;

  select finished_at into first_finished from public.document_extraction_jobs where company_id = home
    and document_version_id = v1 and status = 'succeeded' and available_at is null and lease_expires_at is null
    and last_error_code is null and updated_at = finished_at;
  perform pg_temp.result_require(first_receipt = jsonb_build_object(
    'company_id', home, 'document_id', pg_temp.result_id('agreement'), 'document_version_id', v1, 'attempt', 1,
    'status', 'succeeded', 'finished_at', first_finished, 'text_status', 'text', 'page_count', 2, 'proposal_count', 1, 'has_pdf', false
  ), 'completion returns the exact bounded receipt');
  perform pg_temp.result_require((select count(*) = 1 from public.document_extraction_results where company_id = home
    and document_version_id = v1 and created_by = pg_temp.result_id('admin') and pdf_envelope is null
    and text_envelope = pg_temp.result_envelope(repeat('A', 40)) and suggestions_envelope = pg_temp.result_envelope(repeat('A', 44))
  ), 'one immutable row contains the exact encrypted arrays for a historical PDF');
  perform pg_temp.result_require((select count(*) = 1 from public.document_versions where company_id = home and id = v1
    and encrypted_payload = pg_temp.result_envelope('AA') and content_sha256 = repeat('0', 64)),
    'publication preserves the original ciphertext and digest');
  event_after := jsonb_build_object('status', 'succeeded', 'text_status', 'text', 'page_count', 2, 'proposal_count', 1, 'has_pdf', false);
  perform pg_temp.result_require((select count(*) = 1 from public.events where company_id = home
    and kind = 'vault.document.extraction_completed' and payload ->> 'record_id' = v1::text
    and created_by = pg_temp.result_id('admin') and workspace_scope = 'record' and not privileged
    and payload = jsonb_build_object(
      'record_type', 'document_extraction', 'record_id', v1,
      'source', jsonb_build_object('document_id', pg_temp.result_id('agreement'), 'document_version_id', v1),
      'before', jsonb_build_object('status', 'running'), 'after', event_after
    )), 'replay adds no events and the single completion event holds only scoped metadata');

  update public.memberships set workspace_scopes = array[]::text[]
    where company_id = home and user_id = pg_temp.result_id('member');
  set local role service_role;
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''agreement'', ''v2'', 1, p_page_count => 1,
    p_proposal_count => 0, p_suggestions => pg_temp.result_envelope(''AAA''))',
    'P0002', 'identical replay loses original authority', 'Extraction attempt unavailable');
  reset role;
  update public.memberships set workspace_scopes = array['record']
    where company_id = home and user_id = pg_temp.result_id('member');
  perform pg_temp.result_require((select count(*) = 1 from public.document_extraction_results where company_id = home
    and document_version_id = v2 and created_by = pg_temp.result_id('member')),
    'authority changes preserve historical results for future authorized reads');

  perform pg_temp.result_denied('update public.document_extraction_results set page_count = 3
    where company_id = pg_temp.result_id(''home'') and document_version_id = pg_temp.result_id(''v1'')', '55000', 'owner cannot mutate results');
  perform pg_temp.result_denied('delete from public.document_extraction_results
    where company_id = pg_temp.result_id(''home'') and document_version_id = pg_temp.result_id(''v1'')', '55000', 'owner cannot delete results');
  -- Include the referencing decision table so PostgreSQL reaches the history trigger.
  perform pg_temp.result_denied('truncate public.document_extraction_results, public.document_term_decisions',
    '55000', 'owner cannot truncate results');
end;
$$;

-- Expiry, retryable failure and permanent failure never make partial results visible.
do $$
declare
  home uuid := pg_temp.result_id('home');
  retry_version uuid := pg_temp.result_id('retry-v1');
  claim jsonb;
  settlement jsonb;
begin
  update public.document_extraction_jobs set lease_expires_at = clock_timestamp() - interval '1 second'
    where company_id = home and document_version_id = retry_version;
  set local role service_role;
  perform pg_temp.result_attempt_denied('home', 'retry', 'retry-v1', 1, 'expired attempt');
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.result_require(claim ->> 'document_version_id' = retry_version::text and claim ->> 'attempt' = '2',
    'reclaim issues the next generation');
  perform pg_temp.result_attempt_denied('home', 'retry', 'retry-v1', 1, 'replaced attempt');
  perform pg_temp.result_require(pg_temp.result_read('home', 'retry', 'retry-v1', 2) is not null, 'new attempt reads source');
  settlement := public.fail_document_extraction_job(home, pg_temp.result_id('retry'), retry_version, 2, 'conversion_failed');
  perform pg_temp.result_require(settlement @> '{"status":"queued","last_error_code":"conversion_failed"}', 'retryable error requeues');
  perform pg_temp.result_attempt_denied('home', 'retry', 'retry-v1', 2, 'settled attempt');
  settlement := public.fail_document_extraction_job(home, pg_temp.result_id('failed'), pg_temp.result_id('failed-v1'), 1, 'invalid_source');
  perform pg_temp.result_require(settlement @> '{"status":"failed","last_error_code":"invalid_source"}', 'permanent error settles');
  perform pg_temp.result_attempt_denied('home', 'failed', 'failed-v1', 1, 'failed attempt');
  reset role;
  perform pg_temp.result_require(not exists (select 1 from public.document_extraction_results where company_id = home
    and document_version_id in (retry_version, pg_temp.result_id('failed-v1'))), 'failed and retried attempts have no results');

  update public.document_extraction_jobs set available_at = clock_timestamp() - interval '1 second'
    where company_id = home and document_version_id = retry_version;
  set local role service_role;
  claim := public.claim_document_extraction_job(home);
  perform pg_temp.result_require(claim ->> 'document_version_id' = retry_version::text and claim ->> 'attempt' = '3',
    'retryable failure permits next generation');
  perform pg_temp.result_attempt_denied('home', 'retry', 'retry-v1', 2, 'earlier attempt cannot settle retried job');
  perform pg_temp.result_require(pg_temp.result_complete('home', 'retry', 'retry-v1', 3) ->> 'status' = 'succeeded', 'current retry publishes');
  perform pg_temp.result_denied('select pg_temp.result_complete(''home'', ''retry'', ''retry-v1'', 1)',
    'P0002', 'stale generation cannot replay identical result', 'Extraction attempt unavailable');
  reset role;
  perform pg_temp.result_require((select attempt = 3 and status = 'succeeded' and last_error_code is null and lease_expires_at is null
    from public.document_extraction_jobs where company_id = home and document_version_id = retry_version),
    'successful retry clears the previous error and lease');
end;
$$;

-- Exercise the application grants independently of RLS, including the bypass role.
do $$
declare
  subject text;
  operation text;
  operations text[] := array[
    'select * from public.document_extraction_results',
    'insert into public.document_extraction_results default values',
    'update public.document_extraction_results set page_count = 3',
    'delete from public.document_extraction_results',
    'truncate public.document_extraction_results',
    'select pg_temp.result_read(''home'', ''agreement'', ''v1'', 1)',
    'select pg_temp.result_complete(''home'', ''agreement'', ''v1'', 1)'
  ];
begin
  perform pg_temp.result_require((select relrowsecurity from pg_class where oid = 'public.document_extraction_results'::regclass),
    'results enable RLS');
  perform pg_temp.result_require((select array_agg(cmd order by cmd) = array['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    from pg_policies where schemaname = 'public' and tablename = 'document_extraction_results'), 'all four result policies exist');

  foreach subject in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider', 'service_role'] loop
    perform set_config('request.jwt.claim.sub', case when subject in ('anon', 'service_role') then ''
      else pg_temp.result_id(subject)::text end, true);
    execute format('set local role %I', case when subject in ('anon', 'service_role') then subject else 'authenticated' end);
    foreach operation in array case when subject = 'service_role' then operations[1:5] else operations end loop
      perform pg_temp.result_denied(operation, '42501', subject || ': direct access or worker-only RPC denied');
    end loop;
    perform pg_temp.result_denied('select opencharter_private.extraction_envelope_bytes(''{}''::jsonb)',
      '42501', subject || ': private helper denied');
    reset role;
  end loop;
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Test each RLS expression independently. Temporary grants and policies roll back.
do $$
declare
  subject text;
  database_role text;
  result_count bigint;
  affected bigint;
  insert_result text := 'insert into public.document_extraction_results
    (company_id, document_id, document_version_id, created_by, text_status, page_count, proposal_count, text_envelope, suggestions_envelope)
    values (pg_temp.result_id(''home''), pg_temp.result_id(''failed''), pg_temp.result_id(''failed-v1''), pg_temp.result_id(''member''),
      ''text'', 2, 1, pg_temp.result_envelope(repeat(''A'', 40)), pg_temp.result_envelope(repeat(''A'', 44)))';
  update_result text := 'update public.document_extraction_results set page_count = 3
    where company_id = pg_temp.result_id(''home'') and document_version_id = pg_temp.result_id(''v1'')';
  rls_error text := 'new row violates row-level security policy for table "document_extraction_results"';
begin
  grant select, insert, update, delete on public.document_extraction_results to anon, authenticated;
  grant usage on schema opencharter_private to anon, authenticated;
  grant execute on function opencharter_private.extraction_envelope_bytes(jsonb) to anon, authenticated;
  foreach subject in array array['anon', 'admin', 'member', 'counsel', 'finance', 'advisor', 'foreign-admin', 'outsider'] loop
    begin
      database_role := case when subject = 'anon' then 'anon' else 'authenticated' end;
      perform set_config('request.jwt.claim.sub', case when subject = 'anon' then '' else pg_temp.result_id(subject)::text end, true);
      execute format('set local role %I', database_role);
      select count(*) into result_count from public.document_extraction_results
        where company_id in (pg_temp.result_id('home'), pg_temp.result_id('foreign'));
      perform pg_temp.result_require(result_count = 0, subject || ': SELECT hides both tenants');
      perform pg_temp.result_denied(insert_result, '42501', subject || ': INSERT rejects a well-framed unpublished version', rls_error);
      reset role;

      create policy test_result_read on public.document_extraction_results for select to anon, authenticated
        using (company_id = pg_temp.result_id('home') and document_version_id = pg_temp.result_id('v1'));
      create policy test_result_change on public.document_extraction_results for update to anon, authenticated
        using (false)
        with check (company_id = pg_temp.result_id('home') and document_version_id = pg_temp.result_id('v1'));
      execute format('set local role %I', database_role);
      execute update_result;
      get diagnostics affected = row_count;
      perform pg_temp.result_require(affected = 0, subject || ': UPDATE USING hides the visible row');
      delete from public.document_extraction_results where company_id = pg_temp.result_id('home') and document_version_id = pg_temp.result_id('v1');
      get diagnostics affected = row_count;
      perform pg_temp.result_require(affected = 0, subject || ': DELETE hides the visible row');
      reset role;

      alter policy test_result_change on public.document_extraction_results
        using (company_id = pg_temp.result_id('home') and document_version_id = pg_temp.result_id('v1')) with check (false);
      execute format('set local role %I', database_role);
      perform pg_temp.result_denied(update_result, '42501', subject || ': UPDATE WITH CHECK rejects result changes', rls_error);
      raise exception using errcode = 'ZT381';
    exception when sqlstate 'ZT381' then null;
    end;
  end loop;
  raise exception using errcode = 'ZT381';
exception when sqlstate 'ZT381' then null;
end;
$$;
