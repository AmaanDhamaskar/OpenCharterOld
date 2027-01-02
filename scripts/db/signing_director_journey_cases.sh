# Run after installing the T266 execute-only role profile.
if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/migrations/20261201005800_signing_standard_freeze.sql || exit 1
  cat supabase/tests/isolated/signing_standard_freeze_roles.sql || exit 1
  cat supabase/migrations/20261201005810_signing_standard_seal_approval.sql || exit 1
  cat supabase/tests/isolated/signing_standard_seal_roles.sql || exit 1
  cat supabase/migrations/20261201005820_signing_standard_issuance.sql || exit 1
  cat supabase/tests/isolated/signing_standard_issuance_roles.sql || exit 1
  cat supabase/migrations/20261201005830_signing_standard_completion.sql || exit 1
  cat supabase/tests/isolated/signing_standard_completion_roles.sql || exit 1
} | sql signing_standard_freeze_roles -f - >"$work/signing-standard-freeze-roles.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Standard freeze roles input line \1 SQLSTATE \2/p' \
    "$work/signing-standard-freeze-roles.out" >&2
  fail 'Could not install the disposable standard freeze roles.'
fi
timeout --kill-after=2s 150s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u OC_CHECKED_DOCUMENT_FIXTURE -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --director-journey-and-freeze ||
  fail 'The disposable two-director signing and standard freeze journeys failed.'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/isolated/signing_standard_freeze_rls.sql || exit 1
  cat supabase/tests/isolated/signing_standard_seal_rls.sql || exit 1
  cat supabase/tests/isolated/signing_standard_issuance_rls.sql || exit 1
} | sql signing_standard_freeze_rls -f - >"$work/signing-standard-freeze-rls.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Standard freeze RLS input line \1 SQLSTATE \2/p' \
    "$work/signing-standard-freeze-rls.out" >&2
  fail 'The disposable standard freeze privilege and RLS controls failed.'
fi
# Keep the original two-tenant controls independent of the additional fixtures.
timeout --kill-after=2s 195s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u OC_CHECKED_DOCUMENT_FIXTURE -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --director-completion ||
  fail 'The disposable standard publication and consent closure cases failed.'

if ! {
  printf '%s\n' '\set VERBOSITY verbose'
  cat supabase/tests/isolated/signing_standard_completion_rls.sql || exit 1
} | sql signing_standard_completion_rls -f - >"$work/signing-standard-completion-rls.out" 2>&1; then
  sed -nE 's/^psql:<stdin>:([0-9]+): ERROR:  ([0-9A-Z]{5}): .*$/Standard completion RLS input line \1 SQLSTATE \2/p' \
    "$work/signing-standard-completion-rls.out" >&2
  fail 'The disposable standard completion privilege and RLS controls failed.'
fi

# Run the virtual-clock case last.
timeout --kill-after=2s 150s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u OC_CHECKED_DOCUMENT_FIXTURE -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --director-term-cutoff ||
  fail 'The disposable standard freeze director-term cutoff case failed.'

echo 'Standard freeze, seal approval, private issuance and recovery, atomic completion, director-term cutoff, frozen prefix and RLS controls passed.'
