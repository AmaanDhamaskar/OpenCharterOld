import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
const { startDevelopmentSupabase, withDevelopmentStartupLock } = (await import(
  launcher
)) as {
  startDevelopmentSupabase: (
    workdir: string,
    projectId: string,
    options?: { adoptRetainedVolume?: boolean },
  ) => Promise<number>;
  withDevelopmentStartupLock: <T>(
    workdir: string,
    start: () => Promise<T>,
  ) => Promise<T>;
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
        labels: { [projectLabel]: project, [workdirLabel]: workdir } as Record<
          string,
          string
        >,
        running: true,
        mode: "network-id",
        networks: { supabase_network_opencharter: { NetworkID: "network-id" } },
        ports: ports as Record<string, ReturnType<typeof publication>[] | null>,
      },
    ]),
  );
}

function simulateProject({
  running = false,
  retainedVolume = false,
  stopFails = false,
} = {}) {
  let networkPresent = running;
  let volumePresent = running || retainedVolume;
  const containers = projectContainers();
  const present = new Set(running ? Object.keys(containers) : []);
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
    driver: "local",
    scope: "local",
    options: null as Record<string, string> | null,
    labels: {
      [projectLabel]: project,
      ...(running ? { [ownerLabel]: workdir } : {}),
    } as Record<string, string>,
  };
  function createContainers() {
    Object.keys(containers).forEach((id) => present.add(id));
  }
  startLocalSupabase.mockImplementation(async () => createContainers());
  docker.mockImplementation(async ([type, action, ...args]) => {
    const response = (stdout: string) => ({ stdout: `${stdout}\n` });
    if (type === "version") return response("linux 29.0.0");
    switch (`${type} ${action}`) {
      case "volume ls":
        return response(volumePresent ? "supabase_db_opencharter" : "");
      case "volume create":
        if (!volumePresent) {
          volumePresent = true;
          const labels = args
            .filter((arg) => arg.startsWith("--label="))
            .map((arg) => arg.slice("--label=".length).split("="));
          volume.labels = Object.fromEntries(labels);
        }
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
        const filters = args.flatMap((arg, index) =>
          arg === "--filter" ? [args[index + 1]] : [],
        );
        const matches = [...present].filter((id) =>
          filters.every((filter) => {
            if (filter.startsWith("name="))
              return new RegExp(filter.slice("name=".length), "u").test(
                containers[id].name,
              );
            const [, label, value] = filter.split("=");
            return containers[id].labels[label] === value;
          }),
        );
        return response(matches.join("\n"));
      }
      case "container inspect":
        return response(
          args
            .slice(2)
            .map((id) => JSON.stringify(containers[id]))
            .join("\n"),
        );
      case "container stop":
        if (stopFails) throw new Error("Synthetic Docker stop failure");
        args.forEach((id) => {
          containers[id].running = false;
        });
        return response(args.join("\n"));
      default:
        throw new Error("Unexpected Docker command");
    }
  });
  return { containers, createContainers, network, present, volume };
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

  it("blocks overlapping startup in a checkout and releases the lock after failure", async () => {
    const checkout = await mkdtemp(join(tmpdir(), "opencharter-start-"));
    const secondStart = vi.fn().mockResolvedValue(54321);
    try {
      await expect(
        withDevelopmentStartupLock(checkout, async () => {
          await expect(
            withDevelopmentStartupLock(checkout, secondStart),
          ).rejects.toThrow(/holds this checkout's lock/);
          expect(secondStart).not.toHaveBeenCalled();
          throw new Error("Synthetic startup failure");
        }),
      ).rejects.toThrow("Synthetic startup failure");
      await expect(
        withDevelopmentStartupLock(checkout, secondStart),
      ).resolves.toBe(54321);
    } finally {
      await rm(checkout, { recursive: true, force: true });
    }
  });

  it("creates an owned volume and loopback bridge and reuses them on repeat startup", async () => {
    const { volume } = simulateProject();
    await expect(start()).resolves.toBe(54321);
    await expect(start()).resolves.toBe(54321);
    expect(volume.labels).toEqual({
      [projectLabel]: project,
      [ownerLabel]: workdir,
    });
    expect(
      docker.mock.calls
        .map(([args]) => args)
        .filter((args) => args[1] === "create"),
    ).toEqual([
      [
        "volume",
        "create",
        "--driver=local",
        `--label=${projectLabel}=${project}`,
        `--label=${ownerLabel}=${workdir}`,
        "supabase_db_opencharter",
      ],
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
      const { containers } = simulateProject({ running: true });
      containers[service].ports[port] = addresses;
      await expect(start()).rejects.toThrow(
        /port bindings.*docs\/DATABASE\.md/,
      );
      expect(startLocalSupabase).not.toHaveBeenCalled();
      expect(docker.mock.calls.some(([args]) => args[1] === "stop")).toBe(
        false,
      );
    },
  );

  it("stops all new containers if their effective bindings are unsafe", async () => {
    const { containers } = simulateProject();
    containers.inbucket.ports["8025/tcp"] = [publication(54324, "0.0.0.0")];
    await expect(start()).rejects.toThrow(/port bindings/);
    expect(startLocalSupabase).toHaveBeenCalledOnce();
    expect(
      docker.mock.calls
        .map(([args]) => args)
        .filter((args) => args[1] === "stop"),
    ).toEqual([["container", "stop", ...Object.keys(containers)]]);
    expect(Object.values(containers).every(({ running }) => !running)).toBe(
      true,
    );
    expect(docker.mock.calls.some(([args]) => args[1] === "rm")).toBe(false);
  });

  it("preserves pre-existing containers and containers from other checkouts", async () => {
    const { containers, present } = simulateProject({ running: true });
    present.delete("inbucket");
    containers.inbucket.ports["8025/tcp"] = [publication(54324, "0.0.0.0")];
    containers.foreign = {
      ...containers.auth,
      name: "/supabase_unrelated_opencharter",
      labels: {
        [projectLabel]: project,
        [workdirLabel]: "/other/checkouts/opencharter",
      },
    };
    await expect(start()).rejects.toThrow(/port bindings/);
    expect(
      docker.mock.calls
        .map(([args]) => args)
        .filter((args) => args[1] === "stop"),
    ).toEqual([["container", "stop", "inbucket"]]);
    expect(containers.inbucket.running).toBe(false);
    expect(containers.auth.running).toBe(true);
    expect(containers.db.running).toBe(true);
    expect(containers.foreign.running).toBe(true);
  });

  it("stops project containers a failed Supabase CLI command already created", async () => {
    const { createContainers } = simulateProject();
    startLocalSupabase.mockImplementation(async () => {
      createContainers();
      throw new Error("Could not start local Supabase.");
    });
    await expect(start()).rejects.toThrow("Could not start local Supabase.");
    expect(docker).toHaveBeenCalledWith(
      ["container", "stop", "auth", "db", "inbucket", "kong", "rest"],
      expect.any(String),
    );
  });

  it("reports both the unsafe binding and an unverified cleanup", async () => {
    const { containers } = simulateProject({ stopFails: true });
    containers.inbucket.ports["8025/tcp"] = [publication(54324, "0.0.0.0")];
    await expect(start()).rejects.toThrow(
      /non-loopback port bindings.*Could not verify that containers.*were stopped/,
    );
  });

  it("rejects a new stack with a missing service", async () => {
    const { containers } = simulateProject();
    delete containers.rest;
    await expect(start()).rejects.toThrow(
      /missing one or more required containers/,
    );
  });

  it("rejects a network with another checkout's ownership label", async () => {
    const { network } = simulateProject({ running: true });
    network.labels[ownerLabel] = "/other/checkouts/opencharter";
    await expect(start()).rejects.toThrow(
      /network is unsafe or belongs to another checkout/,
    );
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects a bridge configured for direct routing", async () => {
    const { network } = simulateProject({ running: true });
    network.options["com.docker.network.bridge.gateway_mode_ipv4"] = "routed";
    await expect(start()).rejects.toThrow(/network is unsafe/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects a network attached to an unrelated container", async () => {
    const { network } = simulateProject({ running: true });
    network.endpoints.unrelated = {};
    await expect(start()).rejects.toThrow(/unrelated container/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects another checkout's containers", async () => {
    const { containers } = simulateProject({ running: true });
    containers.db.labels[workdirLabel] = "/other/checkouts/opencharter";
    await expect(start()).rejects.toThrow(
      /container is unsafe or belongs to another checkout/,
    );
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects an unlabeled container using a required service's name", async () => {
    const { containers } = simulateProject({ running: true });
    Reflect.deleteProperty(containers.kong.labels, projectLabel);
    await expect(start()).rejects.toThrow(/container is unsafe/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("rejects an unrelated same-name volume", async () => {
    const { volume } = simulateProject({ retainedVolume: true });
    delete volume.labels[projectLabel];
    await expect(start()).rejects.toThrow(/unrelated Docker volume/);
    expect(startLocalSupabase).not.toHaveBeenCalled();
  });

  it("reuses an owned database volume after its network and containers are removed", async () => {
    const { volume } = simulateProject({ retainedVolume: true });
    volume.labels[ownerLabel] = workdir;
    await expect(start()).resolves.toBe(54321);
    expect(
      docker.mock.calls.some(
        ([args]) => args[0] === "volume" && args[1] === "create",
      ),
    ).toBe(false);
  });

  it("requires an explicit opt-in for a project-only legacy volume", async () => {
    const { volume } = simulateProject({ retainedVolume: true });
    await expect(start()).rejects.toThrow(
      /no checkout owner.*--adopt-retained-volume/,
    );
    expect(startLocalSupabase).not.toHaveBeenCalled();
    expect(docker.mock.calls.some(([args]) => args[1] === "create")).toBe(
      false,
    );

    await expect(
      startDevelopmentSupabase(workdir, project, { adoptRetainedVolume: true }),
    ).resolves.toBe(54321);
    expect(volume.labels).toEqual({ [projectLabel]: project });
    await expect(start()).rejects.toThrow(/no checkout owner/);
  });

  it.each([ownerLabel, workdirLabel])(
    "refuses to adopt a volume owned by another checkout according to %s",
    async (label) => {
      const { volume } = simulateProject({ retainedVolume: true });
      volume.labels[label] = "/other/checkouts/opencharter";
      await expect(
        startDevelopmentSupabase(workdir, project, {
          adoptRetainedVolume: true,
        }),
      ).rejects.toThrow(/unrelated Docker volume/);
      expect(startLocalSupabase).not.toHaveBeenCalled();
    },
  );

  it("refuses to adopt a project-only volume with custom driver options", async () => {
    const { volume } = simulateProject({ retainedVolume: true });
    volume.options = { type: "none", device: "/other/checkout", o: "bind" };
    await expect(
      startDevelopmentSupabase(workdir, project, { adoptRetainedVolume: true }),
    ).rejects.toThrow(/unrelated Docker volume/);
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
