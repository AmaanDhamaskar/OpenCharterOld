# Sourced after the T33 cases in the same disposable database.
{
  for file in \
    supabase/migrations/20261201005310_signing_guest_invitation_storage.sql \
    supabase/migrations/20261201005320_signing_guest_challenge_storage.sql \
    supabase/migrations/20261201005330_signing_guest_session_storage.sql \
    supabase/migrations/20261201005340_signing_guest_limits.sql \
    supabase/migrations/20261201005350_signing_address_evidence.sql
  do
    cat "$file" || exit 1
    printf '\n'
  done
} 2>/dev/null | sql evidence_setup >/dev/null 2>&1 ||
  fail 'Could not apply the signing address evidence race migrations.'

sql evidence_setup >/dev/null 2>&1 <<'SQL' || fail 'Could not seed the signing address evidence race.'
do $$
declare
  tenant constant uuid := md5('signing-race-home')::uuid;
  envelope constant uuid := md5('signing-address-race-envelope')::uuid;
  review constant uuid := md5('signing-address-race-review')::uuid;
  assignment constant uuid := md5('signing-address-race-assignment')::uuid;
  commitment constant bytea := decode(repeat('ab', 32), 'hex');
  key_wrap constant jsonb := jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
    'ciphertext', repeat('A', 43), 'tag', repeat('A', 22));
begin
  insert into opencharter_private.signing_envelopes
    (company_id, id, purpose, mode, key_version, wrapped_envelope_key)
  values (tenant, envelope, 'signing', 'standard', 1, key_wrap);

  insert into opencharter_private.signing_envelope_reviews
    (company_id, envelope_id, id, revision_number, mode, review_commitment, recipient_routing)
  values (tenant, envelope, review, 1, 'standard', commitment, 'parallel');

  insert into opencharter_private.signing_envelope_recipients
    (company_id, envelope_id, review_revision_id, review_revision_number, assignment_id, principal_id,
     contact_version_id, purpose, mode, role, routing, wrapped_delivery_contact)
  values (tenant, envelope, review, 1, assignment, md5('signing-address-race-principal')::uuid,
    md5('signing-address-race-contact')::uuid, 'signing', 'standard', 'signer', 'parallel', key_wrap);
end;
$$;
SQL

signing_address_append_sql=$(cat <<'SQL'
select event_count from opencharter_private.append_signing_event(
  md5('signing-race-home')::uuid, md5('signing-address-race-envelope')::uuid,
  md5('signing-address-race-review')::uuid, 'signed', 'recipient',
  md5('signing-address-race-assignment')::uuid, decode(repeat('ab', 32), 'hex'),
  md5('signing-address-race-evidence')::uuid
);
SQL
)

check_signing_address_denials() {
  local pending_append=$1
  sql evidence_attachment 3>&- -v "pending_append=$pending_append" >/dev/null 2>&1 <<'SQL'
-- A lock timeout would also produce 55P03. Bound the statement so a blocking lock fails this check.
set lock_timeout = 0;
set statement_timeout = '5s';

create function pg_temp.expect_signing_address_denial(
  p_sequence integer, p_expected_state text, p_expected_constraint text default null
)
returns void language plpgsql as $$
declare
  failed_constraint text;
begin
  insert into opencharter_private.signing_address_evidence
    (company_id, envelope_id, review_revision_id, mode, assignment_id, event_sequence, evidence_id, wrapped_address)
  values (md5('signing-race-home')::uuid, md5('signing-address-race-envelope')::uuid,
    md5('signing-address-race-review')::uuid, 'standard', md5('signing-address-race-assignment')::uuid,
    p_sequence, md5('signing-address-race-evidence')::uuid,
    jsonb_build_object('formatVersion', 1, 'nonce', repeat('A', 16),
      'ciphertext', repeat('D', 112), 'tag', repeat('A', 22)));
  raise exception 'The signing address evidence attachment unexpectedly succeeded';
exception when lock_not_available or check_violation then
  get stacked diagnostics failed_constraint = constraint_name;
  if sqlstate <> p_expected_state or
    (p_expected_constraint is not null and failed_constraint is distinct from p_expected_constraint) then
    raise;
  end if;
end;
$$;

\if :pending_append
select pg_temp.expect_signing_address_denial(1, '55P03');
\else
select pg_temp.expect_signing_address_denial(2, '23514', 'signing_address_evidence_unambiguous_event');
select pg_temp.expect_signing_address_denial(1, '23514', 'signing_address_evidence_unambiguous_event');
\endif
SQL
}

# Commit the event the attachment targets. Pause a second append of the same T15 context before commit.
first_signing_address_sequence=$(sql evidence_setup -c "$signing_address_append_sql" 2>/dev/null) ||
  fail 'Could not commit the initial signing address evidence event.'
[[ "$first_signing_address_sequence" == 1 ]] || fail 'The initial signing address evidence event was not first.'
start_writer evidence_appender "$signing_address_append_sql" 'The competing signing address append did not reach its pause.'
mapfile -t evidence_append_output < "$work/evidence_appender.out"
[[ "${#evidence_append_output[@]}" == 2 && "${evidence_append_output[0]}" == 2 &&
  "${evidence_append_output[1]}" == ready ]] || fail 'The competing signing address append did not return sequence two.'

check_signing_address_denials true ||
  fail 'An attachment to the committed signing event did not receive the retryable lock error.'
printf '%s\n' 'commit;' '\q' >&3
exec 3>&-
wait "$writer_pid" || fail 'The competing signing address append did not commit.'
writer_pid=''

check_signing_address_denials false ||
  fail 'After the competing append committed, both signing address attachments must fail as ambiguous.'
