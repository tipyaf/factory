import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const kernelDir = join(repoRoot, "packages", "kernel");

/** Runs `node <folder>/bin/fx.js --version` in a temporary kernel-like folder whose `main.ts` only writes `loaded`. */
async function runLauncher(engines: Record<string, unknown> | undefined): Promise<RunResult> {
  const dir = await mkdtemp(join(tmpdir(), "fx-launcher-"));
  try {
    await mkdir(join(dir, "bin"));
    await mkdir(join(dir, "src", "cli"), { recursive: true });
    await copyFile(join(kernelDir, "bin", "fx.js"), join(dir, "bin", "fx.js"));
    const manifest = { name: "@factory/kernel", version: "0.1.0", type: "module", ...(engines === undefined ? {} : { engines }) };
    await writeFile(join(dir, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
    await writeFile(join(dir, "src", "cli", "main.ts"), 'process.stdout.write("loaded\\n");\n');
    return await run(process.execPath, [join(dir, "bin", "fx.js"), "--version"], dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function refusal(range: string, lowest: string): string {
  return [
    "fx cannot run here: 1 problem(s)",
    `- Node ${process.versions.node} runs fx; packages/kernel/package.json asks for ${range}. Fix: use Node ${lowest}`,
  ].join("\n");
}

describe("REQ-037/S-2 fx checks its runtime at start", () => {
  it("REQ-037/S-2/AC-1 the launcher refuses a Node below the range without loading main.ts", async () => {
    const result = await runLauncher({ node: ">=99.0.0 <100" });
    expect(result.code).toBe(2);
    expect(result.stdout).not.toContain("loaded");
    expect(result.stderr.replace(/\n$/, "")).toBe(refusal(">=99.0.0 <100", "99.0.0"));
  });

  it("REQ-037/S-2/AC-1 the launcher refuses a Node at or above the upper bound", async () => {
    const result = await runLauncher({ node: ">=1.0.0 <2" });
    expect(result.code).toBe(2);
    expect(result.stdout).not.toContain("loaded");
    expect(result.stderr.replace(/\n$/, "")).toBe(refusal(">=1.0.0 <2", "1.0.0"));
  });

  it("REQ-037/S-2/AC-2 the repository's launcher prints the kernel's version and is bin.fx", async () => {
    const manifest = JSON.parse(await readFile(join(kernelDir, "package.json"), "utf8")) as {
      version: string;
      bin: { fx: string };
    };
    const result = await run(process.execPath, [join("packages", "kernel", "bin", "fx.js"), "--version"], repoRoot);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(manifest.version + "\n");
    expect(manifest.bin.fx).toBe("./bin/fx.js");
  });

  it("REQ-037/S-2/AC-4 the real check names the tools the PATH lacks and lets a node-only command run", async () => {
    const pathDir = await mkdtemp(join(tmpdir(), "fx-path-"));
    try {
      await symlink(process.execPath, join(pathDir, "node"));
      const main = join("packages", "kernel", "src", "cli", "main.ts");
      const story = await run(process.execPath, [main, "story", "status", "REQ-001/S-1"], repoRoot, { PATH: pathDir });
      expect(story.code).toBe(2);
      expect(story.stderr).toContain("- git is not on the PATH. Fix: install git or add its folder to the PATH");
      expect(story.stderr).toContain("- pnpm is not on the PATH. Fix: install pnpm or add its folder to the PATH");
      const spec = await run(process.execPath, [main, "--json", "spec", "check"], repoRoot, { PATH: pathDir });
      expect(spec.code).not.toBe(2);
      expect(spec.stdout).not.toContain("TOOLCHAIN_");
    } finally {
      await rm(pathDir, { recursive: true, force: true });
    }
  });

  it("REQ-037/S-2/AC-5 the launcher hands over to main.ts when engines.node is a number", async () => {
    const result = await runLauncher({ node: 26 });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("loaded");
    expect(result.stderr).not.toContain("TypeError");
  });

  it("REQ-037/S-2/AC-5 the launcher hands over to main.ts when the range has no >= bound", async () => {
    const result = await runLauncher({ node: "<1" });
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("loaded");
    expect(result.stderr).not.toContain("TypeError");
  });
});
