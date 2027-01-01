# Run after installing the T266 execute-only role profile.
timeout --kill-after=2s 95s env -u APP_SIGNING_GUEST_KEY -u APP_SIGNING_GUEST_PROOF_KEY \
  -u APP_SIGNING_GUEST_LANDING_KEY -u OC_CHECKED_DOCUMENT_FIXTURE -u NODE_OPTIONS \
  node packages/signing/src/guest-redemption/isolated-exchange.ts "$container" --director-journey ||
  fail 'The disposable two-director signing journey failed.'
