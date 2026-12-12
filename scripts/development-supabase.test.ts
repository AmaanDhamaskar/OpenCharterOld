import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { docker, requireLocalDocker, startLocalSupabase, supabase } = vi.hoisted(
  () => ({
    docker:
      vi.fn<(args: string[], failure: string) => Promise<{ stdout: string }>>(),
    requireLocalDocker: vi.fn<() => Promise<string>>(),
    startLocalSupabase: vi.fn<() => Promise<void>>(),
    supabase: vi.fn<() => Promise<string>>(),
  }),
);
vi.mock("./local-supabase.mjs", () => ({
  docker,
  requireLocalDocker,
  startLocalSupabase,
  supabase,
}));

const launcher = "./development-supabase.mjs";
const { startDevelopmentSupabase } = (await import(launcher)) as {
  startDevelopmentSupabase: (
    workdir: string,
    projectId: string,
  ) => Promise<number>;
};
const workdir = resolve("fictional-checkout");
const project = "opencharter";
const bindingOption = "com.docker.network.bridge.host_binding_ipv4";
const projectLabel = "com.supabase.cli.project";
const workdirLabel = "com.supabase.cli.workdir";
const ownerLabel = "org.opencharter.development-workdir";

function publication(hostPort: number, hostIp = "127.0.0.1") {
  return { HostIp: hostIp, HostPort: String(hostPort) };
}

function projectContainers() {
  const ports = {
    auth: { "9999/tcp": null },
    db: { "5432/tcp": [publication(54322)] },
    inbucket: {
      "8025/tcp": [publication(54324)],
      "1025/tcp": [publication(54325)],
    },
    kong: { "8000/tcp": [publication(54321)], "8001/tcp": null },
    rest: { "3000/tcp": null },
  };
  return Object.fromEntries(
    Object.entries(ports).map(([service, ports]) => [
      service,
      {
        name: `/supabase_${service}_${project}`,
        labels: { [projectLabel]: project, [workdirLabel]: workdir },
        running: true,
        mode: "network-id",
        networks: { supabase_network_opencharter: { NetworkID: "network-id" } },
        ports: ports as Record<string, ReturnType<typeof publication>[] | null>,
      },
    ]),
  );
}

function simulateProject(running = false) {
  let networkPresent = running;
  const containers = projectContainers();
  const network = {
    id: "network-id",
    name: "supabase_network_opencharter",
    driver: "bridge",
    scope: "local",
    ipv6: false,
    labels: { [ownerLabel]: workdir },
    options: { [bindingOption]: "127.0.0.1" } as Record<string, string>,
    endpoints: {} as Record<string, object>,
  };
  const volume = {
    labels: { [projectLabel]: project } as Record<string, string>,
  };
  startLocalSupabase.mockImplementation(async () => {
    running = true;
  });
  docker.mockImplementation(async ([type, action, ...args]) => {
    const response = (stdout: string) => ({ stdout: `${stdout}\n` });
    if (type === "version") return response("linux 29.0.0");
    switch (`${type} ${action}`) {
      case "volume ls":
        return response("supabase_db_opencharter");
      case "volume inspect":
        return response(JSON.stringify(volume));
      case "network ls":
        return response(networkPresent ? network.id : "");
      case "network create":
        networkPresent = true;
        return response(network.id);
      case "network inspect":
        return response(JSON.stringify(network));
      case "container ls": {
        const filter = args[args.indexOf("--filter") + 1];
        const matches = Object.entries(containers).filter(([, container]) =>
          filter.startsWith("label=")
            ? filter ===
              `label=${projectLabel}=${container.labels[projectLabel]}`
            : new RegExp(filter.slice("name=".length), "u").test(
                container.name,
              ),
        );
        return response(running ? matches.map(([id]) => id).join("\n") : "");
      }
      case "container inspect":
        return response(
          args
            .slice(2)
            .map((id) => JSON.stringify(containers[id]))
            .join("\n"),
        );
      default:
        throw new Error("Unexpected Docker command");
    }
  });
  return { containers, network, volume };
}

describe("development Supabase loopback startup", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("DOCKER_HOST", undefined);
    requireLocalDocker.mockResolvedValue("unix:///synthetic/docker.sock");
    supabase.mockResolvedValue(
      `{ // project config\n"project_id": "${project}" }`,
    );
  });

  afterEach(() => vi.unstubAllEnvs());

  const start = () => startDevelopmentSupabase(workdir, project);

  it("creates an owned loopback bridge and reuses it on repeat startup", async () => {
    simulateProject();
    await expect(start()).resolves.toBe(54321);
    await expect(start()).resolves.toBe(54321);
    expect(
      docker.mock.calls
        .map(([args]) => args)
        .filter((args) => args[1] === "create"),
    ).toEqual([
      [
        "network",
        "create",
        "--driver=bridge",
        "--ipv6=false",
        `--opt=${bindingOption}=127.0.0.1`,
        `--label=${ownerLabel}=${workdir}`,
        "supabase_network_opencharter",
      ],
    ]);
    expect(startLocalSupabase).toHaveBeenCalledTimes(2);
    expect(startLocalSupabase).toHaveBeenCalledWith(workdir, project, [
      "--network-id",
      "network-id",
    ]);
  });

  it.each([
    [
      "an IPv4 wildcard API",
      "kong",
      "8000/tcp",
      [publication(54321, "0.0.0.0")],
    ],
    [
      "an IPv6 wildcard database",
      "db",
      "5432/tcp",
      [publication(54322), publication(54322, "::")],
    ],
    [
      "a LAN SMTP address",
      "inbucket",
      "1025/tcp",
      [publication(54325, "192.0.2.5")],
    ],
    ["an absent inbox binding", "inbucket", "8025/tcp", null],
    ["an extra published port", "rest", "3000/tcp", [publication(54327)]],
  ])(
    "refuses %s before invoking Supabase",
    async (_name, service, port, addresses) => {
      const { containers } = simulateProject(true);
      containers[service].ports[port] = addresses;
      await expect(start()).rejects.toThrow(
        /port bindings.*docs\/DATABASE\.md/,
      );
      expect(startLocalSupabase).not.toHaveBeenCalled();
    },
  );

  it("rejects a new stack if the effective bindings are unsafe", async () => {
    const { containers } = simulateProject();
    containers.inbucket.ports["8025/tcp"] = [publication(54324, "0.0.0.0")];
    await expect(start()).rejects.toThrow(/port bindings/);
    expect(startLocalSupabase).toHaveBeenCalledOnce();
  });

  it("rejects a new stack with a missing service", async () => {
    const { containers } = simulateProject();
    delete containers.rest;
    await expect(start()).rejects.toThrow(
      /missing one or more required containers/,
    );
  });

  it("rejects a network with another checkout's ownership label", async () => {
    const { network } = simulateProject(true);
    network.labels[ownerLabel] = "/other/checkouts/opencharter";
    await expect(start()).rejects.toThrow(
      /network is unsafe or belongs to another checkout/,
    );
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects a bridge configured for direct routing", async () => {
    const { network } = simulateProject(true);
    network.options["com.docker.network.bridge.gateway_mode_ipv4"] = "routed";
    await expect(start()).rejects.toThrow(/network is unsafe/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects a network attached to an unrelated container", async () => {
    const { network } = simulateProject(true);
    network.endpoints.unrelated = {};
    await expect(start()).rejects.toThrow(/unrelated container/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects another checkout's containers", async () => {
    const { containers } = simulateProject(true);
    containers.db.labels[workdirLabel] = "/other/checkouts/opencharter";
    await expect(start()).rejects.toThrow(
      /container is unsafe or belongs to another checkout/,
    );
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects an unlabeled container using a required service's name", async () => {
    const { containers } = simulateProject(true);
    Reflect.deleteProperty(containers.kong.labels, projectLabel);
    await expect(start()).rejects.toThrow(/container is unsafe/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects an unrelated same-name volume", async () => {
    const { volume } = simulateProject();
    delete volume.labels[projectLabel];
    await expect(start()).rejects.toThrow(/unrelated Docker volume/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects unsupported Docker Engine versions", async () => {
    docker.mockResolvedValue({ stdout: "linux 27.3.0\n" });
    await expect(start()).rejects.toThrow(/Docker Engine 28 or later/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects a different configured project before touching project resources", async () => {
    simulateProject();
    supabase.mockResolvedValue('{"project_id":"other"}');
    await expect(start()).rejects.toThrow(/requires project_id/);
    expect(docker).toHaveBeenCalledTimes(1);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });
});
