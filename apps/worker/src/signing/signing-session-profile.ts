import { z } from "zod";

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
    (name) => "  pg_catalog.current_setting('" + name + "', true),",
  ),
  "  pg_catalog.current_setting('plpgsql.print_strict_params', true)",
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
  configuration: "synthetic-t87-v2",
  workload: "guest-code",
});

export const syntheticGuestStartTarget = Object.freeze({
  ...syntheticGuestTarget,
  workload: "guest-start",
});

export const syntheticGuestRecoveryTarget = Object.freeze({
  ...syntheticGuestTarget,
  workload: "guest-recovery",
});

const targetSchema = z.strictObject({
  host: z.literal(syntheticGuestTarget.host),
  port: z.literal(syntheticGuestTarget.port),
  database: z.literal(syntheticGuestTarget.database),
  login: z.literal(syntheticGuestTarget.login),
  role: z.literal(syntheticGuestTarget.role),
  build: z.literal(syntheticGuestTarget.build),
  configuration: z.literal(syntheticGuestTarget.configuration),
  workload: z.literal(syntheticGuestTarget.workload),
});

const qualificationSchema = z.strictObject({
  kind: z.literal("synthetic"),
  target: targetSchema,
  transport: z.literal("verified-direct-primary-host-and-ca"),
  access: z.literal("verified-signing-acls-and-rls"),
  installedBuild: z.literal("verified-build-and-platform"),
  diagnostics: z.literal("verified-sinks-and-restricted-settings"),
  issuedAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
});

const guestStartQualificationSchema = qualificationSchema.extend({
  target: targetSchema.extend({
    workload: z.literal(syntheticGuestStartTarget.workload),
  }),
});

const guestRecoveryQualificationSchema = qualificationSchema.extend({
  companyId: z.uuid(),
  target: targetSchema.extend({
    workload: z.literal(syntheticGuestRecoveryTarget.workload),
  }),
});

export type SyntheticGuestRecoveryQualification = Readonly<
  z.infer<typeof guestRecoveryQualificationSchema>
>;

export type SyntheticGuestStartQualification = Readonly<
  z.infer<typeof guestStartQualificationSchema>
>;

export type SyntheticGuestQualification = Readonly<
  z.infer<typeof qualificationSchema>
>;

const profileTextSchema = z.string().max(1_024);
const profileSchema = z.tuple([
  z.int().positive(),
  z.string(),
  z.string(),
  z.string(),
  z.boolean(),
  z.boolean(),
  ...Object.keys(settings).map(() => z.string()),
  // An unregistered GUC is covered by independent qualification evidence.
  z.literal("off").nullable(),
]);

const maxQualificationMs = 60_000;

export function qualificationExpiry(
  evidence: unknown,
  now: number,
  workload: "guest-code" | "guest-start" | "guest-recovery" = "guest-code",
): number | undefined {
  const schema =
    workload === "guest-start"
      ? guestStartQualificationSchema
      : workload === "guest-recovery"
        ? guestRecoveryQualificationSchema
        : qualificationSchema;
  const qualification = schema.safeParse(evidence);
  if (!qualification.success) return undefined;

  const { issuedAt, expiresAt } = qualification.data;
  if (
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
  const checked = profileTextSchema.safeParse(text);
  if (!checked.success) return false;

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
    const decoded: unknown = JSON.parse(checked.data);
    const observed = profileSchema.safeParse(decoded);
    return (
      observed.success &&
      expected.every((value, index) => observed.data[index] === value)
    );
  } catch {
    return false;
  }
}
