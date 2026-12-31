# Run after the T199 exchange commits the independent signer and viewer fixtures.
document_preparation_helpers=$(cat supabase/tests/isolated/signing_verified_guest_session_logout.sql \
  supabase/tests/isolated/signing_disclosed_guest_command_lock.sql \
  supabase/tests/isolated/signing_document_preparation.sql)

if ! {
  printf '%s\n' '\set VERBOSITY verbose' "$document_preparation_helpers"
  cat <<'SQL'
begin;
select pg_temp.check_document_controls();
rollback;

-- The pending overlay must fail at actual commit and roll back by itself.
\set ON_ERROR_STOP off
begin;
select pg_temp.prepare_document(args, gen_random_uuid(), '{"command":"preview","ordinal":1}',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000) is not null as prepared
from pg_temp.disclosed_signer_target() \gset
\set prepared_state :SQLSTATE
commit;
\set unfinished_state :SQLSTATE
\set ON_ERROR_STOP on

select :'prepared_state' = '00000' and :'unfinished_state' = '23514' as unfinished_rejected \gset
\if :unfinished_rejected
\else
do $$begin raise exception 'Unfinished document preparation did not fail at commit'; end$$;
\endif

-- Reuse this exact operation after two rollbacks, including a late commit.
select gen_random_uuid() as signer_operation \gset
begin;
select pg_temp.check_document_success(args, '{"command":"preview","ordinal":1}', :'signer_operation',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();
rollback;

begin;
select pg_temp.check_document_success(args, '{"command":"preview","ordinal":1}', :'signer_operation',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 1500)
from pg_temp.disclosed_signer_target();
select pg_sleep(1.5);
\set ON_ERROR_STOP off
commit;
\set late_state :SQLSTATE
\set ON_ERROR_STOP on

select :'late_state' = '42501'
  and not exists (select 1 from opencharter_private.signing_document_preparations) as rolled_back \gset
\if :rolled_back
\else
do $$begin raise exception 'A rolled-back preparation reserved the operation'; end$$;
\endif

select pg_temp.check_document_success(args, '{"command":"preview","ordinal":1}', :'signer_operation',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();
select pg_temp.check_document_success(args, '{"command":"download","ordinal":2}', gen_random_uuid(),
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.guest_logout_target('viewer committed notice');

select pg_temp.assert_document_denied(args, :'signer_operation', '{"command":"download","ordinal":2}',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();
select pg_temp.assert_document_denied(args, gen_random_uuid(), '{"command":"preview","ordinal":1}',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();
SQL
  cat supabase/tests/signing_document_preparation.sql supabase/tests/isolated/signing_document_preparation_rls.sql
  cat <<'SQL'
-- An expired reservation keeps its audit, but a new request may make the
-- same selection on the original disclosure using a fresh proof verdict.
select pg_sleep(greatest(0, deadline_ms::numeric / 1000 - extract(epoch from clock_timestamp())) + 0.025)
from opencharter_private.signing_document_preparations where operation_id = :'signer_operation';
select pg_temp.assert_document_denied(args, :'signer_operation', '{"command":"preview","ordinal":1}',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();

select gen_random_uuid() as renewed_operation \gset
select pg_temp.check_document_success(args, '{"command":"preview","ordinal":1}', :'renewed_operation',
  floor(extract(epoch from clock_timestamp()) * 1000)::bigint + 5000)
from pg_temp.disclosed_signer_target();

select exists (
  select 1
  from opencharter_private.signing_document_preparations as original
  join opencharter_private.signing_document_preparations as renewed
    using (company_id, disclosure_operation_id, flow_id, session_id, command, ordinal, document_version_id)
  where (original.operation_id, renewed.operation_id) = (:'signer_operation'::uuid, :'renewed_operation'::uuid)
    and original.preparation_id <> renewed.preparation_id
    and original.deadline_ms <= floor(extract(epoch from renewed.prepared_at) * 1000)
) as independently_prepared \gset
\if :independently_prepared
\else
do $begin raise exception 'A fresh exchange failed to preserve the original preparation and disclosure'; end$;
\endif
SQL
} | sql signing_document_preparation_controls -f - >"$work/signing-document-preparation.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Document preparation input line \1 SQLSTATE \2/p' \
    "$work/signing-document-preparation.out" >&2
  fail 'The disposable document preparation controls failed.'
fi

echo 'Committed signer and viewer preparations verified scope, frame measurements, unchanged journals, retry, expiry, reauthorization and access isolation.'
