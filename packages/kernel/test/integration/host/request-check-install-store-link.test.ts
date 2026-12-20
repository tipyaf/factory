import { tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LoopConfig } from "../../../src/story/config.ts";
import { readLoopConfig } from "../../../src/story/config.ts";
import type { RequestCheckReport } from "../../../src/story/request.ts";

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

const PROJECT = [
  "format: 1",
  "project: { id: p, confidentiality: internal, autonomy_level: L1, repositories: [{ url: https://x/y, main_branch: main }] }",
  "components:",
  "  k: { path: k, stack_profile: profiles/p.yaml, business_logic: [], io: [] }",
  "",
].join("\n");

describe("REQ-026/S-4 the install cannot reach outside the store through a link it planted", () => {
  const savedPath = process.env["PATH"];
  let base = "";

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(testTempRoot(), "fx-store-link-")));
  });

  afterEach(async () => {
    process.env["PATH"] = savedPath;
    if (base !== "") await rm(base, { recursive: true, force: true });
  });

  it("REQ-026/S-4/AC-1 a store's projects folder replaced by a link does not let the next install write where it points", async () => {
    const store = join(base, "store");
    const victim = join(base, "victim");
    const root = join(base, "root");
    const worktree = join(base, "wt");
    const bin = join(base, "bin");
    for (const dir of [join(store, "projects"), victim, join(root, ".factory", "profiles"), worktree, bin]) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(join(bin, "pnpm"), `#!/bin/sh\necho ${store}\n`, { mode: 0o755 });
    await writeFile(join(root, ".factory", "project.yaml"), PROJECT);
    const projects = join(store, "projects");
    const script = `if [ -L ${projects} ]; then echo x > ${projects}/pwned; else rm -rf ${projects} && ln -s ${victim} ${projects}; fi`;
    await writeFile(join(root, ".factory", "profiles", "p.yaml"), `format: 1\ninstall: { command: ${JSON.stringify(script)} }\n`);
    process.env["PATH"] = `${bin}:${savedPath ?? ""}`;
    const config = readLoopConfig(PROJECT);
    await installChecks(root, worktree, config);
    await installChecks(root, worktree, config);
    expect(await stat(join(victim, "pwned")).then(() => true, () => false)).toBe(false);
  }, 120_000);
});
