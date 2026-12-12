import { existsSync } from "node:fs";
import { mkdir, rmdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import ts from "typescript";
import {
  docker,
  requireLocalDocker,
  startLocalSupabase,
  supabase,
} from "./local-supabase.mjs";

const bindingOption = "com.docker.network.bridge.host_binding_ipv4";
const loopback = "127.0.0.1";
const projectLabel = "com.supabase.cli.project";
const workdirLabel = "com.supabase.cli.workdir";
const ownerLabel = "org.opencharter.development-workdir";
const servicePorts = {
  auth: [],
  db: ["5432/tcp"],
  inbucket: ["8025/tcp", "1025/tcp"],
  kong: ["8000/tcp"],
  rest: [],
};
const services = Object.keys(servicePorts);

function refuse(reason) {
  throw new Error(`${reason} See docs/DATABASE.md for local project recovery.`);
}

export async function withDevelopmentStartupLock(workdir, start) {
  const tempDir = join(workdir, "supabase", ".temp");
  const lock = join(tempDir, "opencharter-start.lock");
  try {
    await mkdir(tempDir, { recursive: true });
    await mkdir(lock);
  } catch (error) {
    if (error.code === "EEXIST")
      refuse("Another local Supabase startup holds this checkout's lock.");
    refuse("Could not lock this checkout for local Supabase startup.");
  }
  try {
    return await start();
  } finally {
    await rmdir(lock);
  }
}

async function inspect(type, ids, fields) {
  if (!ids.length) return [];
  const failure = `Could not inspect local Docker ${type} resources.`;
  const template = Object.entries(fields).map(
    ([name, field]) => `"${name}":{{json .${field}}}`,
  );
  const { stdout } = await docker(
    [type, "inspect", "--format", `{${template.join(",")}}`, ...ids],
    failure,
  );
  try {
    return stdout.trimEnd().split("\n").map(JSON.parse);
  } catch {
    throw new Error(failure);
  }
}

async function list(type, filters, field = "ID") {
  const { stdout } = await docker(
    [
      type,
      "ls",
      ...(type === "container" ? ["--all"] : []),
      ...(type === "volume" ? [] : ["--no-trunc"]),
      ...filters.flatMap((filter) => ["--filter", filter]),
      "--format",
      `{{.${field}}}`,
    ],
    `Could not list local Docker ${type} resources.`,
  );
  return stdout.trim().split(/\s+/u).filter(Boolean);
}

async function requireDevelopmentConfig(workdir, projectId) {
  const configPath = join(workdir, "supabase", "config");
  if (["json", "jsonc"].some((ext) => existsSync(`${configPath}.${ext}`)))
    throw new Error(
      "pnpm db:start requires the checkout's supabase/config.toml.",
    );
  // Let the pinned CLI parse TOML, then use the workspace's JSONC parser for
  // its dry-run result. The output can contain sensitive configuration.
  const stdout = await supabase(
    workdir,
    ["config", "convert", "--dry-run"],
    "Could not read the local Supabase configuration.",
  );
  const result = ts.parseConfigFileTextToJson("config.jsonc", stdout);
  if (result.error || result.config?.project_id !== projectId)
    throw new Error(`pnpm db:start requires project_id = "${projectId}".`);
}

async function requireSupportedDocker() {
  const socket = await requireLocalDocker();
  if (process.env.DOCKER_HOST && process.env.DOCKER_HOST !== socket)
    throw new Error(
      "Select the same local Docker socket for Docker and Supabase.",
    );
  const { stdout } = await docker(
    ["version", "--format", "{{.Server.Os}} {{.Server.Version}}"],
    "Could not read the local Docker Engine version.",
  );
  // Earlier releases can expose loopback-published ports on the local network.
  const version = stdout.trim().match(/^linux ([0-9]+)\./u);
  if (!version || Number(version[1]) < 28)
    throw new Error("pnpm db:start requires Linux Docker Engine 28 or later.");
}

async function hasProjectVolume(name, projectId, workdir, adoptRetainedVolume) {
  const names = await list("volume", [`name=^${name}$`], "Name");
  if (!names.length) return false;

  const [{ labels, driver, scope, options }] = await inspect("volume", names, {
    labels: "Labels",
    driver: "Driver",
    scope: "Scope",
    options: "Options",
  });
  const owners = [labels?.[ownerLabel], labels?.[workdirLabel]].filter(
    (owner) => owner !== undefined,
  );
  if (
    labels?.[projectLabel] !== projectId ||
    driver !== "local" ||
    scope !== "local" ||
    Object.keys(options ?? {}).length > 0 ||
    owners.some((owner) => owner !== workdir)
  ) {
    refuse("An unrelated Docker volume conflicts with this Supabase project.");
  }
  if (!owners.length && !adoptRetainedVolume)
    refuse(
      "The retained database volume has no checkout owner. Verify its origin before running pnpm db:start --adopt-retained-volume.",
    );
  return true;
}

async function readNetwork(id, name, workdir) {
  const [network] = await inspect("network", [id], {
    id: "Id",
    name: "Name",
    driver: "Driver",
    scope: "Scope",
    ipv6: "EnableIPv6",
    labels: "Labels",
    options: "Options",
    endpoints: "Containers",
  });
  if (
    network?.id !== id ||
    network.name !== name ||
    network.driver !== "bridge" ||
    network.scope !== "local" ||
    network.ipv6 !== false ||
    network.labels?.[ownerLabel] !== workdir ||
    network.options?.[bindingOption] !== loopback ||
    Object.keys(network.options).length !== 1
  )
    refuse(
      "The existing local Supabase network is unsafe or belongs to another checkout.",
    );
  return network;
}

async function projectContainerIds(projectId) {
  return new Set([
    ...(await list("container", [`label=${projectLabel}=${projectId}`])),
    ...(await list("container", [
      `name=^/supabase_(${services.join("|")})_${projectId}$`,
    ])),
  ]);
}

async function verifyProject(
  projectId,
  workdir,
  network,
  ids,
  requireAll = false,
) {
  const containers = await inspect("container", [...ids], {
    name: "Name",
    labels: "Config.Labels",
    running: "State.Running",
    mode: "HostConfig.NetworkMode",
    networks: "NetworkSettings.Networks",
    ports: "NetworkSettings.Ports",
  });
  if (
    Object.keys(network?.endpoints ?? {}).some((id) => !ids.has(id)) ||
    (containers.length > 0 && !network)
  )
    refuse(
      "An unrelated container or an existing stack uses the local Supabase network name.",
    );

  const checked = new Map();
  for (const container of containers) {
    const service = services.find(
      (name) => container.name === `/supabase_${name}_${projectId}`,
    );
    const attached = Object.values(container.networks ?? {});
    if (
      !service ||
      container.labels?.[projectLabel] !== projectId ||
      container.labels?.[workdirLabel] !== workdir ||
      !container.running ||
      ![network.id, network.name].includes(container.mode) ||
      attached.length !== 1 ||
      attached[0].NetworkID !== network.id
    )
      refuse(
        "A local Supabase container is unsafe or belongs to another checkout.",
      );

    const required = servicePorts[service];
    const bindings = Object.entries(container.ports ?? {}).filter(
      ([, addresses]) => addresses !== null,
    );
    if (
      bindings.length !== required.length ||
      bindings.some(
        ([port, addresses]) =>
          !required.includes(port) ||
          !Array.isArray(addresses) ||
          addresses.length !== 1 ||
          addresses[0]?.HostIp !== loopback ||
          !/^[1-9][0-9]{0,4}$/u.test(addresses[0]?.HostPort) ||
          Number(addresses[0].HostPort) > 65535,
      )
    )
      refuse(
        "Local Supabase has missing, unexpected or non-loopback port bindings.",
      );
    checked.set(service, container);
  }

  if (requireAll && checked.size !== services.length)
    refuse("Local Supabase is missing one or more required containers.");
  return Number(checked.get("kong")?.ports["8000/tcp"][0].HostPort);
}

async function stopNewProjectContainers(projectId, workdir, existingIds) {
  const ownedIds = await list("container", [
    `label=${projectLabel}=${projectId}`,
    `label=${workdirLabel}=${workdir}`,
  ]);
  const newIds = ownedIds.filter((id) => !existingIds.has(id));
  if (newIds.length)
    await docker(
      ["container", "stop", ...newIds],
      "Could not stop containers from the failed startup.",
    );
}

export async function startDevelopmentSupabase(
  workdir,
  projectId,
  { adoptRetainedVolume = false } = {},
) {
  await requireSupportedDocker();
  await requireDevelopmentConfig(workdir, projectId);
  const volumeName = `supabase_db_${projectId}`;
  const existingVolume = await hasProjectVolume(
    volumeName,
    projectId,
    workdir,
    adoptRetainedVolume,
  );
  const networkName = `supabase_network_${projectId}`;
  const ids = await list("network", [`name=^${networkName}$`]);
  if (ids.length > 1)
    refuse("Multiple Docker networks match this local Supabase project.");
  const existing = ids.length
    ? await readNetwork(ids[0], networkName, workdir)
    : undefined;
  const existingIds = await projectContainerIds(projectId);
  await verifyProject(projectId, workdir, existing, existingIds);

  if (!existingVolume) {
    await docker(
      [
        "volume",
        "create",
        "--driver=local",
        `--label=${projectLabel}=${projectId}`,
        `--label=${ownerLabel}=${workdir}`,
        volumeName,
      ],
      "Could not create the local Supabase database volume.",
    );
    // Creating a Docker volume can return an existing volume of the same name.
    if (!(await hasProjectVolume(volumeName, projectId, workdir, false)))
      refuse("Could not verify the local Supabase database volume.");
  }

  let id = existing?.id;
  if (!id) {
    const { stdout } = await docker(
      [
        "network",
        "create",
        "--driver=bridge",
        "--ipv6=false",
        `--opt=${bindingOption}=${loopback}`,
        `--label=${ownerLabel}=${workdir}`,
        networkName,
      ],
      "Could not create the local Supabase loopback network. Check Docker or retry pnpm db:start.",
    );
    id = stdout.trim();
    await readNetwork(id, networkName, workdir);
  }

  try {
    await startLocalSupabase(workdir, projectId, ["--network-id", id]);
    return await verifyProject(
      projectId,
      workdir,
      await readNetwork(id, networkName, workdir),
      await projectContainerIds(projectId),
      true,
    );
  } catch (error) {
    try {
      await stopNewProjectContainers(projectId, workdir, existingIds);
    } catch {
      refuse(
        `${error.message} Could not verify that containers from the failed startup were stopped.`,
      );
    }
    throw error;
  }
}
