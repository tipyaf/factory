import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { containerArgs, containerProblems, entryProblems, leftovers, loginCopy, placeTurn, type ContainerFacts } from "../../../src/story/container.ts";
import type { LiveRun } from "../../../src/story/live-run.ts";

const CHECKOUT = "/home/u/factory";
const WORKTREE = "/home/u/factory.worktrees/REQ-010-S-1";
const PODMAN = { path: "/usr/bin/podman", uid: 0, mode: 0o100755, file: true };

const GOOD: ContainerFacts = { platform: "linux", podman: PODMAN, checkout: CHECKOUT, workdir: { path: WORKTREE, real: WORKTREE } };

function codes(change: Partial<ContainerFacts>): string[] {
  return containerProblems({ ...GOOD, ...change }).map((item: Problem) => item.code);
}

describe("REQ-061/S-2 the refusals of a container", () => {
  it("REQ-061/S-2/AC-1 canary: each fact that is not good refuses the container by its own code", () => {
    expect(codes({})).toEqual([]);
    expect(codes({ platform: "darwin", podman: null })).toEqual(["CONTAINER_PLATFORM"]);

    const podmans: readonly ContainerFacts["podman"][] = [
      null,
      { ...PODMAN, path: "/usr/local/bin/podman" },
      { ...PODMAN, uid: 1000 },
      { ...PODMAN, mode: 0o100775 },
      { ...PODMAN, mode: 0o100757 },
    ];
    for (const podman of podmans) expect(codes({ podman }), JSON.stringify(podman)).toEqual(["CONTAINER_PODMAN"]);

    const workdirs: readonly ContainerFacts["workdir"][] = [
      { path: CHECKOUT, real: CHECKOUT },
      { path: "/home/u/link/REQ-010-S-1", real: WORKTREE },
      { path: WORKTREE, real: null },
    ];
    for (const workdir of workdirs) expect(codes({ workdir }), JSON.stringify(workdir)).toEqual(["CONTAINER_WORKDIR"]);
  });
});

const GB = 1_073_741_824;
const LIMITS = { memoryBytes: 2 * GB, cpus: 2, processes: 512, worktreeBytes: GB, maxRuns: 2 };

function same(path: string): { path: string; real: string } {
  return { path, real: path };
}

/** The facts of a machine and a worktree where a container run can start. */
const COMPLETE: ContainerFacts = {
  ...GOOD,
  uid: 1000,
  runtimeFolder: { uid: 1000, mode: 0o40700, folder: true },
  programs: [same("/opt/claude/claude"), { path: "/usr/bin/node", real: "/opt/node/bin/node" }],
  readablePaths: [same("/usr/lib/git-core"), same(`${CHECKOUT}/node_modules`), same(`${CHECKOUT}/packages/kernel/node_modules`)],
  protectedPaths: [same(`${WORKTREE}/.git`), { path: `${WORKTREE}/.gitmodules`, real: null }],
  machineMemory: 4 * GB,
  container: LIMITS,
};

describe("REQ-061/S-3 the machine facts of a container", () => {
  it("REQ-061/S-3/AC-1 canary: accepts complete good facts, and each unsafe one refuses the container by its own code", () => {
    // an absent .gitmodules and memory that fits exactly are good
    expect(codes(COMPLETE)).toEqual([]);
    const variants: readonly (readonly [string, Partial<ContainerFacts>])[] = [
      ["CONTAINER_MEMORY", { container: { ...LIMITS, memoryBytes: null } }],
      ["CONTAINER_MEMORY", { container: { ...LIMITS, memoryBytes: 2 * GB + 1 } }],
      ["CONTAINER_MEMORY", { container: { ...LIMITS, maxRuns: 3 } }],
      ["CONTAINER_PATH", { programs: [same("/home/u/.local/bin/claude")] }],
      ["CONTAINER_PATH", { programs: [{ path: "/home/u/bin/node", real: "/usr/bin/node" }] }],
      ["CONTAINER_PATH", { programs: [{ path: "/usr/bin/node", real: "/home/u/node" }] }],
      ["CONTAINER_PATH", { programs: [same("/usr-local/bin/node")] }],
      ["CONTAINER_PATH", { readablePaths: [same("/srv/tools")] }],
      ["CONTAINER_PATH", { readablePaths: [same("/home/u/other/node_modules")] }],
      ["CONTAINER_RUNTIME_FOLDER", { runtimeFolder: null }],
      ["CONTAINER_RUNTIME_FOLDER", { runtimeFolder: { uid: 1000, mode: 0o100700, folder: false } }],
      ["CONTAINER_RUNTIME_FOLDER", { runtimeFolder: { uid: 1001, mode: 0o40700, folder: true } }],
      ["CONTAINER_RUNTIME_FOLDER", { runtimeFolder: { uid: 1000, mode: 0o40750, folder: true } }],
      ["CONTAINER_RUNTIME_FOLDER", { runtimeFolder: { uid: 1000, mode: 0o40701, folder: true } }],
      ["CONTAINER_WORKDIR", { protectedPaths: [same(`${WORKTREE}/.git`), { path: `${WORKTREE}/.claude`, real: "/home/u/.claude" }] }],
      ["CONTAINER_WORKDIR", { protectedPaths: [{ path: `${WORKTREE}/.git`, real: null }] }],
      // a component path with `..`: outside the worktree, there or not, normalized or not
      ["CONTAINER_WORKDIR", { protectedPaths: [same("/home/u/victim/test/integration/host")] }],
      ["CONTAINER_WORKDIR", { protectedPaths: [{ path: "/home/u/victim/test/integration/host", real: null }] }],
      ["CONTAINER_WORKDIR", { protectedPaths: [same(`${WORKTREE}/../../victim/test/integration/host`)] }],
      ["CONTAINER_WORKDIR", { protectedPaths: [same(`${WORKTREE}-2/test/integration/host`)] }],
      ["CONTAINER_WORKDIR", { protectedPaths: [same(WORKTREE)] }],
    ];
    for (const [code, change] of variants) expect(codes({ ...COMPLETE, ...change }), JSON.stringify(change)).toEqual([code]);
  });

  it("REQ-061/S-3/AC-1 canary: refuses a run of uid 0, with every other fact good", () => {
    const problems = containerProblems({ ...COMPLETE, uid: 0, runtimeFolder: { uid: 0, mode: 0o40700, folder: true } });
    expect(problems.map((item: Problem) => item.code)).toEqual(["CONTAINER_START"]);
    expect(problems[0]?.message).toContain("uid 0");
  });
});

const NOW = 1_798_000_000_000;
const NEEDED_MS = 3_300_000;

/** A login file as the engine writes it, with some keys of the login changed; a key set to `undefined` is left out. */
function login(change: Readonly<Record<string, unknown>> = {}): string {
  const claudeAiOauth = { accessToken: "zz-access", refreshToken: "zz-refresh", expiresAt: NOW + 9 * NEEDED_MS, scopes: ["user:inference"], subscriptionType: "zz-plan", rateLimitTier: "zz-tier", extra: "zz-extra", ...change };
  return JSON.stringify({ claudeAiOauth, mcpOAuth: { server: "zz-server" } });
}

describe("REQ-061/S-3 the login copy", () => {
  it("REQ-061/S-3/AC-2 keeps only the listed fields of a login that lasts, one that ends exactly at the need included", () => {
    const kept = { accessToken: "zz-access", scopes: ["user:inference"], subscriptionType: "zz-plan", rateLimitTier: "zz-tier" };
    for (const expiresAt of [NOW + 9 * NEEDED_MS, NOW + NEEDED_MS]) {
      const copy = loginCopy({ text: login({ expiresAt }), now: NOW, neededMs: NEEDED_MS });
      expect(copy.ok).toBe(true);
      if (copy.ok) expect(JSON.parse(copy.text)).toEqual({ claudeAiOauth: { ...kept, expiresAt } });
    }
    const short = loginCopy({ text: login({ subscriptionType: undefined, rateLimitTier: undefined }), now: NOW, neededMs: NEEDED_MS });
    expect(short.ok).toBe(true);
    if (short.ok) expect(JSON.parse(short.text)).toEqual({ claudeAiOauth: { accessToken: "zz-access", scopes: ["user:inference"], expiresAt: NOW + 9 * NEEDED_MS } });
  });

  it("REQ-061/S-3/AC-2 canary: refuses a login that ends too soon or cannot be read, and never quotes it", () => {
    const early = NOW + NEEDED_MS - 1;
    const texts: readonly (string | undefined)[] = [
      login({ expiresAt: early }),
      login({ expiresAt: undefined }),
      login({ expiresAt: "zz-date" }),
      login({ accessToken: undefined }),
      login({ accessToken: "" }),
      "zz-access is not JSON",
      "null",
      undefined,
    ];
    for (const text of texts) {
      const copy = loginCopy({ text, now: NOW, neededMs: NEEDED_MS });
      expect(copy.ok, text).toBe(false);
      if (copy.ok) continue;
      expect(copy.problem.code, text).toBe("CONTAINER_LOGIN");
      expect(copy.problem.message).toContain("direct");
      for (const value of ["zz-", String(early)]) expect(copy.problem.message, text).not.toContain(value);
    }
  });
});

const RUN_NAME = "fx-0123456789ab-20261223t101112345z-89abcdef";
const FOLDER = `/run/user/1000/fx-agent-${RUN_NAME}`;

const RUN: LiveRun = {
  format: 1,
  name: RUN_NAME,
  target: "REQ-010/S-1",
  step: "red",
  agent: "test-author",
  runner: "container",
  started_at: "2026-12-23T10:11:12.345Z",
  time_limit_ms: 1200,
  pid: 424_242,
  process_start: "boot-1/987654",
};

const INPUT = {
  run: RUN,
  checkout: CHECKOUT,
  folder: FOLDER,
  home: "/home/u",
  uid: 1000,
  gid: 1001,
  node: "/opt/node/bin/node",
  workdir: WORKTREE,
  modules: [`${CHECKOUT}/node_modules`],
  protectedPaths: [`${WORKTREE}/.git`, `${WORKTREE}/.claude/settings.json`],
  timeMs: 1200,
  memoryBytes: 2 * GB,
  cpus: 1.5,
  processes: 512,
  worktreeBytes: GB,
};

/** The options between `run` and the last four elements, each with its value, in alphabetical order. */
function options(args: readonly string[]): string[] {
  const found: string[] = [];
  for (const item of args.slice(1, -4)) {
    if (item.startsWith("--")) found.push(item);
    else found.push(`${found.pop() ?? ""} ${item}`);
  }
  return found.sort();
}

const OPTIONS: readonly string[] = [
  "--interactive",
  "--read-only",
  "--read-only-tmpfs=false",
  "--network none",
  "--http-proxy=false",
  "--log-driver none",
  "--cap-drop all",
  "--security-opt no-new-privileges",
  "--security-opt unmask=/proc/*",
  "--userns keep-id",
  "--user 1000:1001",
  "--pid private",
  "--ipc private",
  "--uts private",
  "--ulimit core=0:0",
  "--pull never",
  "--memory 2147483648",
  "--memory-swap 2147483648",
  "--cpus 1.5",
  "--pids-limit 512",
  "--ulimit fsize=1073741824:1073741824",
  "--timeout 122",
  `--name ${RUN_NAME}`,
  `--label factory.run=${RUN_NAME}`,
  `--label factory.checkout=${CHECKOUT}`,
  "--label factory.pid=424242",
  "--label factory.process-start=boot-1/987654",
  "--volume /usr:/usr:ro",
  "--volume /opt:/opt:ro",
  `--volume ${CHECKOUT}/node_modules:${CHECKOUT}/node_modules:ro`,
  "--volume /etc/ssl/certs/ca-certificates.crt:/etc/ssl/certs/ca-certificates.crt:ro",
  "--volume /etc/claude-code/managed-settings.json:/etc/claude-code/managed-settings.json:ro",
  "--volume /etc/ld.so.cache:/etc/ld.so.cache:ro",
  "--volume /etc/nsswitch.conf:/etc/nsswitch.conf:ro",
  `--volume ${WORKTREE}/.git:${WORKTREE}/.git:ro`,
  `--volume ${WORKTREE}/.claude/settings.json:${WORKTREE}/.claude/settings.json:ro`,
  `--volume ${FOLDER}/entry.ts:/run/factory/entry.ts:ro`,
  `--volume ${FOLDER}/call.json:/run/factory/call.json:ro`,
  `--volume ${FOLDER}/login.json:/home/u/.claude/.credentials.json:ro`,
  `--volume ${FOLDER}/egress:/run/factory/egress:ro`,
  `--volume ${WORKTREE}:${WORKTREE}:rw`,
  "--tmpfs /tmp:rw,nosuid,nodev,mode=1777",
  "--tmpfs /home/u:rw,nosuid,nodev",
];

describe("REQ-061/S-3 the arguments of podman run", () => {
  it("REQ-061/S-3/AC-3 canary: holds each option and mount of the list once, and nothing else", () => {
    const args = containerArgs(INPUT);
    expect(args[0]).toBe("run");
    expect(args.slice(-4)).toEqual(["--rootfs", `${FOLDER}/root`, "/opt/node/bin/node", "/run/factory/entry.ts"]);
    expect(options(args)).toEqual([...OPTIONS].sort());
  });

  it("REQ-061/S-3/AC-3 labels a start that is not known with an empty text", () => {
    const args = containerArgs({ ...INPUT, run: { ...RUN, process_start: null } });
    expect(options(args)).toEqual(OPTIONS.map((item) => (item.startsWith("--label factory.process-start=") ? "--label factory.process-start=" : item)).sort());
  });
});

describe("REQ-061/S-4 the way out of the container", () => {
  it("REQ-061/S-4/AC-4 canary: mounts the socket folder once, read only, and opens no network and no port", () => {
    const found = options(containerArgs(INPUT));
    expect(found.filter((item) => item.includes("egress"))).toEqual([`--volume ${FOLDER}/egress:/run/factory/egress:ro`]);
    expect(found.filter((item) => item.startsWith("--network"))).toEqual(["--network none"]);
    expect(found.filter((item) => item.startsWith("--publish") || item.startsWith("-p"))).toEqual([]);
  });
});

const NONCE = "zz-nonce-1";

/** A report line of the entry program, with some of its parts changed. */
function report(change: { readonly sandbox?: unknown; readonly uid?: number; readonly limits?: Readonly<Record<string, string | null>> } = {}): string {
  return JSON.stringify({
    factory: "container-check",
    sandbox: change.sandbox ?? { code: 0, output: NONCE },
    limits: { memory: "2147483648", pids: "512", cpu: "200000 100000", ...change.limits },
    uid: change.uid ?? 1000,
  });
}

function reportCodes(line: string, cpus = 2): string[] {
  const problems: readonly Problem[] = entryProblems(line, { nonce: NONCE, container: { ...LIMITS, cpus }, uid: 1000 });
  return problems.map((item) => item.code);
}

interface Placed {
  readonly name: string;
  readonly createdAt: number;
  readonly state: string;
  readonly kernel: "alive" | "dead" | "unknown";
}

function placed(name: string, createdAt: number, state = "running", kernel: Placed["kernel"] = "alive"): Placed {
  return { name, createdAt, state, kernel };
}

/** The answer of `placeTurn` to each of `owns`. */
function turns(list: readonly Placed[], owns: readonly (string | null)[], max: number): string[] {
  return owns.map((own) => {
    const turn: "go" | "wait" = placeTurn(list, own, max);
    return turn;
  });
}

describe("REQ-061/S-3 the verdicts on a container", () => {
  it("REQ-061/S-3/AC-4 canary: accepts a good report only, and names what is wrong in another", () => {
    expect(reportCodes(report())).toEqual([]);
    expect(reportCodes(report({ limits: { cpu: "114999 100000" } }), 1.15)).toEqual([]);

    const wrong: readonly (readonly [string, string])[] = [
      ["CONTAINER_SANDBOX", report({ sandbox: { code: 1, output: NONCE } })],
      ["CONTAINER_SANDBOX", report({ sandbox: { code: 0, output: "" } })],
      ["CONTAINER_LIMITS", report({ limits: { memory: "max" } })],
      ["CONTAINER_LIMITS", report({ limits: { pids: "max" } })],
      ["CONTAINER_LIMITS", report({ limits: { cpu: "max 100000" } })],
      ["CONTAINER_LIMITS", report({ limits: { cpu: "199998 100000" } })],
      ["CONTAINER_LIMITS", report({ limits: { memory: "2147483647" } })],
      ["CONTAINER_LIMITS", report({ limits: { memory: null } })],
      ["CONTAINER_START", report({ uid: 0 })],
      ["CONTAINER_START", "Error: this is not JSON"],
      ["CONTAINER_START", "null"],
      ["CONTAINER_START", '{ "type": "system" }'],
    ];
    for (const [code, line] of wrong) expect(reportCodes(line), line).toEqual([code]);
  });

  it("REQ-061/S-3/AC-4 gives the places in one order and names only the dead containers of this checkout", () => {
    const ended = [placed("fx-0", 1, "exited"), placed("fx-1", 1, "stopped"), placed("fx-2", 1, "dead")];
    const neverStarted = [placed("fx-3", 1, "created", "dead"), placed("fx-4", 1, "initialized", "dead")];
    const twins = [placed("fx-b", 1000), placed("fx-a", 1000)];
    const list = [...ended, ...neverStarted, ...twins];
    expect(turns(list, ["fx-a", "fx-b", "fx-absent", null], 1)).toEqual(["go", "wait", "wait", "wait"]);
    expect(turns(list, ["fx-a", "fx-b", null], 2)).toEqual(["go", "go", "wait"]);
    expect(placeTurn([...ended, ...neverStarted], null, 1)).toBe("go");
    // A later name created earlier comes first; one still being started, or one that runs without its kernel, takes its place.
    expect(placeTurn([placed("fx-a", 1000), placed("fx-z", 999)], "fx-a", 1)).toBe("wait");
    expect(placeTurn([placed("fx-a", 1000), placed("fx-z", 999, "created", "unknown")], "fx-a", 1)).toBe("wait");
    expect(placeTurn([placed("fx-a", 1000), placed("fx-z", 999, "running", "dead")], "fx-a", 1)).toBe("wait");

    const states: Readonly<Record<string, "alive" | "dead" | "unknown">> = { "1 a": "dead", "1 b": "alive", "2 null": "unknown", "3 null": "dead" };
    const containers = [
      { name: "fx-dead", checkout: CHECKOUT, pid: 1, processStart: "a" },
      { name: "fx-alive", checkout: CHECKOUT, pid: 1, processStart: "b" },
      { name: "fx-unknown", checkout: CHECKOUT, pid: 2, processStart: null },
      { name: "fx-gone", checkout: CHECKOUT, pid: 3, processStart: null },
      { name: "fx-other", checkout: `${CHECKOUT}-2`, pid: 1, processStart: "a" },
    ];
    expect(leftovers(containers, CHECKOUT, (pid: number, start: string | null) => states[`${String(pid)} ${String(start)}`] ?? "unknown")).toEqual(["fx-dead", "fx-gone"]);
  });
});
