import { homedir, tmpdir } from "node:os";
import { existsSync, realpathSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoopConfig } from "../../../src/story/config.ts";
import { readLoopConfig } from "../../../src/story/config.ts";
import type { RequestCheckReport } from "../../../src/story/request.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

interface RunOptions {
  readonly root: string;
  readonly readable?: readonly string[];
  readonly writable?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

interface StoreOptions {
  readable?: string[];
  writable?: string[];
  env?: Record<string, string>;
}

interface Ports {
  readonly inBox: () => Promise<boolean>;
  readonly run: (line: string, args: readonly string[], worktree: string, options: RunOptions) => Promise<{ code: number; output: string }>;
  readonly store: (root: string) => Promise<StoreOptions>;
  readonly home: string;
}

type InstallChecks = (root: string, worktree: string, config: LoopConfig, ports: Ports) => Promise<RequestCheckReport[]>;

/** The kernel's `installChecks` with its ports, loaded at run time: the ports come with this story. */
async function installChecks(root: string, worktree: string, config: LoopConfig, ports: Ports): Promise<RequestCheckReport[]> {
  const module: Record<string, unknown> = await import("../../../src/loop/request-check.ts");
  const fn = module["installChecks"];
  if (typeof fn !== "function") throw new Error("src/loop/request-check.ts does not export installChecks");
  return (fn as InstallChecks)(root, worktree, config, ports);
}

const KERNEL = fileURLToPath(new URL("../../../", import.meta.url));
const ENTRY = join(KERNEL, "src", "cli", "box-install-main.ts");

const OFFLINE =
  " ERR_PNPM_NO_OFFLINE_TARBALL  A package is missing from the store but cannot download it in offline mode. The missing package may be downloaded from https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz.";

const PROJECT = [
  "format: 1",
  "project: { id: p, confidentiality: internal, autonomy_level: L1, repositories: [{ url: https://x/y, main_branch: main }] }",
  "components:",
  "  k: { path: k, stack_profile: profiles/p.yaml, business_logic: [], io: [] }",
  "",
].join("\n");

interface World {
  readonly ports: Ports;
  readonly runs: RunOptions[];
  readonly storeCalls: string[];
}

describe("REQ-051/S-5 in a box the install check reads only the loop store and names the window", () => {
  let base = "";
  let root = "";
  let worktree = "";
  let home = "";
  let other = "";
  let loopStore = "";
  let config: LoopConfig;

  function world(box: boolean): World {
    const runs: RunOptions[] = [];
    const storeCalls: string[] = [];
    const ports: Ports = {
      inBox: () => Promise.resolve(box),
      run: (_line, _args, _worktree, options) => {
        runs.push(options);
        return Promise.resolve({ code: 1, output: OFFLINE });
      },
      store: (asked) => {
        storeCalls.push(asked);
        return Promise.resolve({ readable: [other], writable: [join(other, "v10", "projects")], env: { npm_config_store_dir: other } });
      },
      home,
    };
    return { ports, runs, storeCalls };
  }

  function installCheck(checks: readonly RequestCheckReport[]): RequestCheckReport {
    const found = checks.filter((check) => check.name === "install");
    expect(found).toHaveLength(1);
    const [check] = found;
    if (check === undefined) throw new Error("no install check");
    return check;
  }

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(testTempRoot(), "fx-box-store-")));
    root = join(base, "root");
    worktree = join(base, "wt");
    home = join(base, "home");
    other = join(base, "other-store");
    loopStore = join(home, ".local", "share", "factory-box", "loop-store");
    for (const dir of [join(root, ".factory", "profiles"), worktree, home, other]) await mkdir(dir, { recursive: true });
    await writeFile(join(root, ".factory", "project.yaml"), PROJECT);
    await writeFile(join(root, ".factory", "profiles", "p.yaml"), `format: 1\ninstall: { command: "exit 1" }\n`);
    config = readLoopConfig(PROJECT);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (base !== "") await rm(base, { recursive: true, force: true });
  });

  it("REQ-051/S-5/AC-2 in a box the failed check's first line names the window entry with the worktree and the store", async () => {
    const { ports } = world(true);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(check.ok).toBe(false);
    const first = check.output.split("\n")[0] ?? "";
    expect(first).toContain(`node "${ENTRY}" "${worktree}" "${loopStore}"`);
    expect(first).toContain("installs it in the box's registry window");
    expect(first).not.toContain("env -i");
    expect(existsSync(ENTRY)).toBe(true);
  });

  it("REQ-051/S-5/AC-2 outside a box the failed check's first line is today's env -i line", async () => {
    const { ports } = world(false);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(check.ok).toBe(false);
    const first = check.output.split("\n")[0] ?? "";
    expect(first).toContain("installs it outside the sandbox");
    expect(first).toContain(`env -i HOME="$HOME"`);
    expect(first).toContain(`--store-dir="${other}"`);
    expect(first).not.toContain("box-install-main.ts");
  });

  it("REQ-051/S-5/AC-2 with no port given, the kernel's own box detection chooses the loop store and the window line", async () => {
    // The default ports, with the three things that would leave this folder replaced: the marker, the sandbox and `pnpm`.
    const runs: RunOptions[] = [];
    vi.stubEnv("HOME", home);
    vi.doMock("../../../src/loop/box-host.ts", async (original) => ({ ...(await original<object>()), inBox: () => Promise.resolve(true) }));
    vi.doMock("../../../src/loop/sandboxed.ts", async (original) => ({
      ...(await original<object>()),
      runSandboxed: (_line: string, _args: readonly string[], _worktree: string, options: RunOptions) => {
        runs.push(options);
        return Promise.resolve({ code: 1, output: OFFLINE });
      },
      spawnCommand: () => Promise.resolve({ code: 1, output: "" }),
    }));
    vi.resetModules();
    try {
      expect(homedir()).toBe(home);
      const { installChecks: withDefaults } = await import("../../../src/loop/request-check.ts");
      const check = installCheck(await withDefaults(root, worktree, config));
      expect(runs.map((options) => options.env?.["npm_config_store_dir"])).toEqual([loopStore]);
      expect(check.output.split("\n")[0] ?? "").toContain(`node "${ENTRY}" "${worktree}" "${loopStore}"`);
    } finally {
      vi.doUnmock("../../../src/loop/box-host.ts");
      vi.doUnmock("../../../src/loop/sandboxed.ts");
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("REQ-051/S-5/AC-3 in a box the run reads only the loop store, made with mode 0700, and the port's store is never asked", async () => {
    const { ports, runs, storeCalls } = world(true);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(storeCalls).toEqual([]);
    expect(runs).toHaveLength(1);
    const [options] = runs;
    expect(options?.env?.["npm_config_store_dir"]).toBe(loopStore);
    expect(options?.readable ?? []).toContain(loopStore);
    expect(options?.readable ?? []).not.toContain(other);
    expect(options?.writable ?? []).toContain(join(loopStore, "v10", "projects"));
    expect(options?.writable ?? []).not.toContain(join(other, "v10", "projects"));
    // The sandbox binds every writable path: one that does not exist stops the run before it starts.
    for (const path of options?.writable ?? []) expect((await lstat(path)).isDirectory()).toBe(true);
    const made = await lstat(loopStore);
    expect(made.isDirectory()).toBe(true);
    expect(made.mode & 0o777).toBe(0o700);
    expect(check.output.split("\n")[0] ?? "").toContain(`"${loopStore}"`);
  });

  it("REQ-051/S-5/AC-3 outside a box the port's store is asked, and the run and the line use it, as today", async () => {
    const { ports, runs, storeCalls } = world(false);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(storeCalls).toEqual([root]);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.env?.["npm_config_store_dir"]).toBe(other);
    expect(check.output.split("\n")[0] ?? "").toContain(`--store-dir="${other}"`);
    expect(existsSync(loopStore)).toBe(false);
  });

  it("REQ-051/S-5/AC-3 in a box a loop store that is a link fails the install check with BOX_LOOP_STORE_UNSAFE and runs nothing", async () => {
    const victim = join(base, "victim");
    await mkdir(victim);
    // Set by chmod, never by mkdir: under umask 077 the folder would start at 0700, the mode the store gets.
    await chmod(victim, 0o755);
    await mkdir(join(loopStore, ".."), { recursive: true });
    await symlink(victim, loopStore);
    const { ports, runs, storeCalls } = world(true);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(check.ok).toBe(false);
    expect(check.output).toContain("BOX_LOOP_STORE_UNSAFE");
    expect(runs).toEqual([]);
    expect(storeCalls).toEqual([]);
    expect((await lstat(loopStore)).isSymbolicLink()).toBe(true);
    expect((await stat(victim)).mode & 0o777).toBe(0o755);

    const factoryBox = join(home, ".local", "share", "factory-box");
    const elsewhere = join(base, "elsewhere");
    await rm(factoryBox, { recursive: true, force: true });
    await mkdir(elsewhere);
    await symlink(elsewhere, factoryBox);
    const linked = world(true);
    const linkedCheck = installCheck(await installChecks(root, worktree, config, linked.ports));
    expect(linkedCheck.ok).toBe(false);
    expect(linkedCheck.output).toContain("BOX_LOOP_STORE_UNSAFE");
    expect(linked.runs).toEqual([]);
    expect(existsSync(join(elsewhere, "loop-store"))).toBe(false);

    for (const inside of [["v10"], ["v10", "projects"]]) {
      await rm(factoryBox, { recursive: true, force: true });
      const link = join(loopStore, ...inside);
      await mkdir(join(link, ".."), { recursive: true });
      await symlink(victim, link);
      const nested = world(true);
      const nestedCheck = installCheck(await installChecks(root, worktree, config, nested.ports));
      expect(nestedCheck.output).toContain("BOX_LOOP_STORE_UNSAFE");
      expect(nested.runs).toEqual([]);
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(existsSync(join(victim, "projects"))).toBe(false);
    }
  });

  it("REQ-051/S-5/AC-3 in a box a loop store that is a file fails the install check with BOX_LOOP_STORE_UNSAFE and runs nothing", async () => {
    await mkdir(join(loopStore, ".."), { recursive: true });
    await writeFile(loopStore, "not a folder");
    const { ports, runs } = world(true);
    const check = installCheck(await installChecks(root, worktree, config, ports));
    expect(check.ok).toBe(false);
    expect(check.output).toContain("BOX_LOOP_STORE_UNSAFE");
    expect(runs).toEqual([]);

    await rm(loopStore);
    await mkdir(loopStore, { mode: 0o700 });
    const owner = (await lstat(loopStore)).uid;
    vi.spyOn(process, "getuid").mockReturnValue(owner + 1);
    const notOwned = world(true);
    const notOwnedCheck = installCheck(await installChecks(root, worktree, config, notOwned.ports));
    vi.restoreAllMocks();
    expect(notOwnedCheck.ok).toBe(false);
    expect(notOwnedCheck.output).toContain("BOX_LOOP_STORE_UNSAFE");
    expect(notOwned.runs).toEqual([]);

    const factoryBox = join(home, ".local", "share", "factory-box");
    await rm(factoryBox, { recursive: true, force: true });
    await writeFile(factoryBox, "not a folder");
    const parentFile = world(true);
    const parentFileCheck = installCheck(await installChecks(root, worktree, config, parentFile.ports));
    expect(parentFileCheck.ok).toBe(false);
    expect(parentFileCheck.output).toContain("BOX_LOOP_STORE_UNSAFE");
    expect(parentFile.runs).toEqual([]);
  });
});
