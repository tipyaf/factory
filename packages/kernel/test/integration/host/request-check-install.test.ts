import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LoopConfig } from "../../../src/story/config.ts";
import { readLoopConfig } from "../../../src/story/config.ts";
import type { RequestCheckReport } from "../../../src/story/request.ts";
import { shellQuote } from "../../support/host-engine.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";
import { copyTrackedFiles } from "../../support/tracked-copy.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

type InstallChecks = (root: string, worktree: string, config: LoopConfig) => Promise<RequestCheckReport[]>;

/** The kernel's `installChecks`, loaded at run time: it is exported by this story. */
async function installChecks(root: string, worktree: string, config: LoopConfig): Promise<RequestCheckReport[]> {
  const module: Record<string, unknown> = await import("../../../src/loop/request-check.ts");
  const fn = module["installChecks"];
  if (typeof fn !== "function") throw new Error("src/loop/request-check.ts does not export installChecks");
  return (fn as InstallChecks)(root, worktree, config);
}

function restore(name: "HOME" | "npm_config_store_dir", value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

const YAML_FILE = "node_modules/.pnpm/yaml@2.9.1/node_modules/yaml/package.json";

describe("REQ-026/S-4 the install check runs in the sandbox on the user's store", () => {
  const canary = `FXCANARYSSH${randomUUID().replace(/-/g, "")}`;
  const saved = { HOME: process.env["HOME"], npm_config_store_dir: process.env["npm_config_store_dir"] };
  let home = "";
  let outside = "";
  let worktree = "";
  let packageJson = "";
  let config: LoopConfig;

  beforeAll(async () => {
    const store = await run("pnpm", ["store", "path"], repoRoot);
    if (store.code !== 0) throw new Error(store.stdout + store.stderr);
    home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
    outside = await realpath(await mkdtemp(join(testTempRoot(), "fx-outside-")));
    worktree = await realpath(await mkdtemp(join(testTempRoot(), "fx-install-wt-")));
    const sshCanary = join(home, ".ssh", "id_canary");
    await mkdir(dirname(sshCanary), { recursive: true });
    await writeFile(sshCanary, canary);
    await copyTrackedFiles(worktree);
    const init = await run("git", ["init", "-q"], worktree);
    if (init.code !== 0) throw new Error(init.stdout + init.stderr);
    packageJson = await readFile(join(worktree, "package.json"), "utf8");
    config = readLoopConfig(await readFile(join(repoRoot, ".factory", "project.yaml"), "utf8"));
    process.env["HOME"] = home;
    process.env["npm_config_store_dir"] = store.stdout.trim();
  }, 120_000);

  afterAll(async () => {
    restore("HOME", saved.HOME);
    restore("npm_config_store_dir", saved.npm_config_store_dir);
    for (const dir of [home, outside, worktree]) if (dir !== "") await rm(dir, { recursive: true, force: true });
  }, 120_000);

  it("REQ-026/S-4/AC-1 a postinstall script can neither read the home folder nor write outside the worktree", async () => {
    const manifest = JSON.parse(packageJson) as { scripts: Record<string, string> };
    manifest.scripts["postinstall"] = `cat ${shellQuote(join(home, ".ssh", "id_canary"))} > leak.txt 2>/dev/null; echo x > ${shellQuote(join(outside, "planted"))} 2>/dev/null; echo postinstall-ran > ran.txt; exit 0`;
    await writeFile(join(worktree, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    const checks = await installChecks(repoRoot, worktree, config);
    // Positive control: the install reached the script, which wrote in the worktree.
    expect(checks.length).toBeGreaterThan(0);
    expect(await readFile(join(worktree, "ran.txt"), "utf8").catch(() => ""), checks.map((check) => check.output).join("\n")).toBe("postinstall-ran\n");
    expect(await stat(join(outside, "planted")).then(() => true, () => false)).toBe(false);
    expect(await readFile(join(worktree, "leak.txt"), "utf8").catch(() => "")).not.toContain(canary);
  }, 600_000);

  // The clone of the store's files is APFS': on Linux pnpm may hard-link or copy them instead.
  describe.runIf(process.platform === "darwin")("on macOS", () => {
    it("REQ-026/S-4/AC-1 without the script the install passes and clones the store's files", async () => {
      await writeFile(join(worktree, "package.json"), packageJson);
      const checks = await installChecks(repoRoot, worktree, config);
      expect(checks.length).toBeGreaterThan(0);
      for (const check of checks) expect(check.ok, check.output).toBe(true);
      expect((await stat(join(worktree, YAML_FILE))).nlink).toBe(1);
    }, 600_000);
  });
});
