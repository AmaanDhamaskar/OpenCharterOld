// Only public, fixed settings are read. Keep the result order part of the
// profile contract, and use the same probe outside and inside the transaction.
const settings = {
  server_version_num: "170012",
  search_path: "pg_catalog, pg_temp",
  client_encoding: "UTF8",
  TimeZone: "UTC",
  transaction_isolation: "read committed",
  transaction_read_only: "off",
  default_transaction_read_only: "off",
  row_security: "on",
  fsync: "on",
  full_page_writes: "on",
  synchronous_commit: "on",
  lock_timeout: "500ms",
  statement_timeout: "2s",
  idle_in_transaction_session_timeout: "1s",
  transaction_timeout: "5s",
  log_parameter_max_length: "0",
  log_parameter_max_length_on_error: "0",
  log_statement: "none",
  log_duration: "off",
  log_min_duration_statement: "-1",
  log_min_duration_sample: "-1",
  log_transaction_sample_rate: "0",
  log_error_verbosity: "terse",
  log_min_messages: "panic",
  log_min_error_statement: "panic",
  local_preload_libraries: "",
} as const;

export const signingSessionProbe = [
  "SELECT pg_catalog.json_build_array(",
  "  pg_catalog.pg_backend_pid(),",
  "  current_catalog, session_user, current_user,",
  "  pg_catalog.pg_is_in_recovery(),",
  "  (SELECT rolcanlogin AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)",
  "   FROM pg_catalog.pg_roles WHERE rolname OPERATOR(pg_catalog.=) current_user),",
  ...Object.keys(settings).map(
    (name, index, names) =>
      "  pg_catalog.current_setting('" +
      name +
      "', true)" +
      (index < names.length - 1 ? "," : ""),
  ),
  ")::pg_catalog.text AS profile",
].join("\n");

// These are fixtures, including the build and configuration identifiers.
// The driver has no live connection or production evidence source.
export const syntheticGuestTarget = Object.freeze({
  host: "fixture.invalid",
  port: 5432,
  database: "fixture",
  login: "fixture",
  role: "fixture",
  build: "synthetic-pg17.12",
  configuration: "synthetic-t87-v1",
  workload: "guest-code",
});

export type SyntheticGuestQualification = Readonly<{
  kind: "synthetic";
  target: typeof syntheticGuestTarget;
  transport: "verified-direct-primary-host-and-ca";
  access: "verified-signing-acls-and-rls";
  installedBuild: "verified-build-and-platform";
  diagnostics: "verified-sinks-and-restricted-settings";
  issuedAt: number;
  expiresAt: number;
}>;

const maxQualificationMs = 60_000;
const maxProfileChars = 1_024;

export function qualificationExpiry(
  evidence: SyntheticGuestQualification,
  now: number,
): number | undefined {
  const { issuedAt, expiresAt, target } = evidence;
  if (
    evidence.kind !== "synthetic" ||
    !target ||
    !Object.entries(syntheticGuestTarget).every(
      ([key, value]) => target[key as keyof typeof target] === value,
    ) ||
    evidence.transport !== "verified-direct-primary-host-and-ca" ||
    evidence.access !== "verified-signing-acls-and-rls" ||
    evidence.installedBuild !== "verified-build-and-platform" ||
    evidence.diagnostics !== "verified-sinks-and-restricted-settings" ||
    !Number.isSafeInteger(issuedAt) ||
    !Number.isSafeInteger(expiresAt) ||
    issuedAt < 0 ||
    issuedAt > now ||
    expiresAt <= now ||
    expiresAt - issuedAt > maxQualificationMs
  ) {
    return undefined;
  }
  return expiresAt;
}

export function matchesSigningSession(
  text: unknown,
  backendPid: number,
): boolean {
  if (typeof text !== "string" || text.length > maxProfileChars) return false;

  const expected = [
    backendPid,
    syntheticGuestTarget.database,
    syntheticGuestTarget.login,
    syntheticGuestTarget.role,
    false,
    true,
    ...Object.values(settings),
  ];
  try {
    const observed: unknown = JSON.parse(text);
    return (
      Array.isArray(observed) &&
      observed.length === expected.length &&
      expected.every((value, index) => observed[index] === value)
    );
  } catch {
    return false;
  }
}
