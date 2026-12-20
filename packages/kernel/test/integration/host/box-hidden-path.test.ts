import { execFileSync } from "node:child_process";
import { constants } from "node:fs";
import { chmod, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";

const HOST = "c/test/integration/host";
const KEPT = "export const kept = 1;\n";
const PROJECT = [
  "format: 1",
  "project:",
  "  id: demo",
  "  autonomy_level: L0",
  "  repositories:",
  "    - { url: TO_BE_SET, main_branch: main }",
  "components:",
  "  c:",
  "    path: c",
  "    stack_profile: profiles/node-ts.yaml",
  "story_loop:",
  "  max_green_runs: 3",
  "",
].join("\n");

let parent = "";

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, encoding: "utf8" });
}

/** A fresh folder under os.tmpdir()'s real path (the Linux sandbox binds only paths it is given). */
async function fresh(name: string): Promise<string> {
  const path = join(parent, name);
  await mkdir(path, { recursive: true });
  return path;
}

/** A repository that is root and worktree at once, as in the box, with one commit. */
async function repository(name: string, files: Readonly<Record<string, string>>): Promise<string> {
  const root = await fresh(name);
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  return root;
}

/** A reader blocked on a FIFO holds a thread of Node's pool: give it the end of the file. After the code no reader exists and the open fails with ENXIO. */
async function unblock(fifo: string): Promise<void> {
  try {
    const handle = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
    await handle.close();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENXIO") throw error;
  }
}

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(await realpath(tmpdir()), "fx-box-hidden-")));
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

describe.runIf(process.platform === "linux")("REQ-048/S-3 hidden paths and no-git runs in the Linux command sandbox", () => {
  it("REQ-048/S-3/AC-1 a hidden folder is empty inside the command sandbox, a readable one is not", async () => {
    const dir = await fresh("d");
    await writeFile(join(dir, "f"), "hidden-canary");
    const tree = await repository("w", { "a.txt": "a\n" });
    const shown = await runSandboxed(`cat ${dir}/f`, [], tree, { root: tree, readable: [dir] });
    expect(shown.code, shown.output).toBe(0);
    expect(shown.output).toContain("hidden-canary");
    const hidden = await runSandboxed(`cat ${dir}/f`, [], tree, { root: tree, readable: [dir], hidden: [dir] });
    expect(hidden.code, hidden.output).not.toBe(0);
    expect(hidden.output).not.toContain("hidden-canary");
    const listing = await runSandboxed(`ls -A ${dir}`, [], tree, { root: tree, readable: [dir], hidden: [dir] });
    expect(listing.code, listing.output).toBe(0);
    expect(listing.output.trim()).toBe("");
  }, 60_000);

  it("REQ-048/S-3/AC-3 with noGit no git command runs, the filters, monitor and hooks of the folder never run, and no restore happens", async () => {
    const markers = await fresh("markers");
    const marker = join(markers, "M");
    const script = async (name: string): Promise<string> => {
      const path = join(markers, name);
      await writeFile(path, `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
      await chmod(path, 0o755);
      return path;
    };
    const root = await repository("r", {
      ".factory/project.yaml": PROJECT,
      ".factory/profiles/node-ts.yaml": 'format: 1\nrunners:\n  unit: { command: "pnpm vitest run {files}" }\n',
      [`${HOST}/a.test.ts`]: KEPT,
      "c/src/index.ts": "export const c = 1;\n",
      ".gitattributes": "* filter=x\n",
    });
    const hooksPath = join(markers, "hooks");
    await mkdir(hooksPath);
    await writeFile(join(hooksPath, "post-checkout"), `#!/bin/sh\ntouch ${marker}\n`);
    await chmod(join(hooksPath, "post-checkout"), 0o755);
    await writeFile(join(root, ".git/hooks/post-checkout"), `#!/bin/sh\ntouch ${marker}\n`);
    await chmod(join(root, ".git/hooks/post-checkout"), 0o755);
    git(["config", "core.fsmonitor", await script("fsmonitor")], root);
    git(["config", "filter.x.smudge", await script("smudge")], root);
    git(["config", "core.hooksPath", hooksPath], root);
    const fakeBin = await fresh("bin");
    await writeFile(join(fakeBin, "git"), `#!/bin/sh\ntouch ${marker}\nexit 1\n`);
    await chmod(join(fakeBin, "git"), 0o755);
    const projectText = await readFile(join(root, ".factory/project.yaml"), "utf8");
    const path = process.env["PATH"];
    process.env["PATH"] = `${fakeBin}:${path ?? ""}`;
    try {
      const result = await runSandboxed("sh -c", ["mv c/test c/test-old; exit 0"], root, { root, noGit: true, projectText });
      expect(result.code, result.output).toBe(126);
      expect(result.output).toMatch(new RegExp(`ENGINE_SANDBOX_PROTECTED_CHANGED[^\\n]*${HOST}`));
      await expect(readFile(marker)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(readFile(join(root, HOST, "a.test.ts"))).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      if (path === undefined) delete process.env["PATH"];
      else process.env["PATH"] = path;
    }
  }, 60_000);
});

describe("REQ-048/S-3 the project file is never opened with noGit", () => {
  it("REQ-048/S-3/AC-4 a FIFO in place of the project file does not block a noGit run that is given the project text", async () => {
    const root = await repository("fifo", { ".factory/project.yaml": PROJECT, "a.txt": "a\n" });
    const fifo = join(root, ".factory/project.yaml");
    await rm(fifo);
    execFileSync("mkfifo", [fifo]);
    const run = runSandboxed("true", [], root, { root, noGit: true, projectText: "" });
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<"late">((resolve) => {
      timer = setTimeout(() => { resolve("late"); }, 5000);
    });
    try {
      const outcome = await Promise.race([run, limit]);
      expect(outcome).not.toBe("late");
      if (outcome !== "late") expect(outcome.code, outcome.output).toBe(0);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      await unblock(fifo);
    }
  }, 60_000);
});
