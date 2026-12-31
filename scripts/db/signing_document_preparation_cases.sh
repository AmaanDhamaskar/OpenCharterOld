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

select pg_temp.check_committed_document(args) from pg_temp.disclosed_signer_target();
select pg_temp.check_committed_document(args) from pg_temp.guest_logout_target('viewer committed notice');
SQL
  cat supabase/tests/isolated/signing_document_preparation_sealed.sql \
    supabase/tests/signing_document_preparation.sql supabase/tests/isolated/signing_document_preparation_rls.sql
} | sql signing_document_preparation_controls -f - >"$work/signing-document-preparation.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Document preparation input line \1 SQLSTATE \2/p' \
    "$work/signing-document-preparation.out" >&2
  fail 'The disposable document preparation controls failed.'
fi

echo 'Committed signer and viewer preparations verified T229 and T231, rollback and reauthorization, complete standard and sealed measurements, unchanged journals and access isolation.'
