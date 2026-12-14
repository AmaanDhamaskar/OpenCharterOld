export function inspectBrowserDatabase(projectId: string) {
  return [
    "inspect",
    "--type=container",
    "--format",
    '{{if .State.Running}}{{.Id}} {{index .Config.Labels "com.supabase.cli.project"}} {{index .Config.Labels "com.supabase.cli.workdir"}}{{end}}',
    `supabase_db_${projectId}`,
  ];
}

export function browserDatabaseCommand(
  inspection: string | null,
  projectId: string,
  workdir: string,
) {
  const containerId = inspection?.slice(0, 64);
  if (
    !/^opencharter-auth-[a-f0-9]{20}$/u.test(projectId) ||
    !containerId ||
    !/^[a-f0-9]{64}$/u.test(containerId) ||
    inspection !== `${containerId} ${projectId} ${workdir}`
  ) {
    throw new Error("The disposable browser database is unavailable");
  }
  return [
    "exec",
    "-i",
    containerId,
    "psql",
    "-XqAt",
    "-v",
    "ON_ERROR_STOP=1",
    "-h",
    "/var/run/postgresql",
    "-U",
    "postgres",
    "-d",
    "postgres",
  ];
}
