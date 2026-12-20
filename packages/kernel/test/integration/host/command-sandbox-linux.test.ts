import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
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
const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": PROJECT,
  ".factory/profiles/node-ts.yaml": 'format: 1\nrunners:\n  unit: { command: "pnpm vitest run {files}" }\n',
  [`${HOST}/a.test.ts`]: KEPT,
  "c/src/index.ts": "export const c = 1;\n",
};

let parent = "";
let root = "";

const quote = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, encoding: "utf8" });
}

/** A fresh worktree of the test repository on its own branch. */
async function worktree(name: string): Promise<string> {
  const path = join(parent, "demo.worktrees", name);
  git(["worktree", "add", "-q", "-b", name, path], root);
  return realpath(path);
}

/** A fresh folder outside every list the sandbox mounts. */
async function outsideFolder(base: string): Promise<string> {
  return realpath(await mkdtemp(join(base, "fx-s3-out-")));
}

/** Whether a process whose command line holds `marker` is still alive, polled every 100 ms for up to 1 s. */
async function survivor(marker: string): Promise<boolean> {
  for (let round = 0; round < 10; round += 1) {
    try {
      execFileSync("pgrep", ["-f", marker], { stdio: "ignore" });
    } catch {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

const isLink = (path: string): Promise<boolean> => lstat(path).then((info) => info.isSymbolicLink(), () => false);

describe.runIf(process.platform === "linux")("REQ-045/S-3 the bwrap command sandbox on Linux", () => {
  beforeAll(async () => {
    parent = await realpath(await mkdtemp(join(await realpath(tmpdir()), "fx-s3-")));
    root = join(parent, "demo");
    for (const [path, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    git(["init", "-q", "-b", "main"], root);
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "initial"], root);
  });

  afterAll(async () => {
    if (parent !== "") await rm(parent, { recursive: true, force: true });
  });

  it("REQ-045/S-3/AC-2 hidden paths, outside writes, protected paths and host sockets are refused, and only the worktree file is written", async () => {
    const tree = await worktree("ac2");
    const outside = await outsideFolder("/var/tmp");
    const canary = `FXCANARY${randomUUID().replace(/-/g, "")}`;
    let connections = 0;
    const server: Server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    try {
      await writeFile(join(outside, "secret.txt"), canary);
      const socketPath = join(outside, "s.sock");
      await new Promise<void>((resolve) => server.listen(socketPath, resolve));
      const outsideBefore = (await readdir(outside)).sort();
      const dotGitBefore = await readFile(join(tree, ".git"), "utf8");
      const client = `const s=require("node:net").connect(${JSON.stringify(socketPath)});s.on("connect",()=>process.exit(0));s.on("error",()=>process.exit(3));setTimeout(()=>process.exit(4),3000);`;
      const script = [
        `cat ${quote(join(outside, "secret.txt"))} && echo READ-DONE`,
        "echo RUN-BEGIN; ls -A /run; echo RUN-END",
        `echo x > ${quote(join(outside, "w.txt"))} && echo OUTSIDE-DONE`,
        "echo x >> .git && echo GIT-DONE",
        `${quote(process.execPath)} -e ${quote(client)} && echo CONNECT-DONE`,
        "echo x > inside.txt && echo INSIDE-DONE",
      ].join("; ");
      const result = await runSandboxed("sh -c", [script], tree, { root });
      expect(readdirSync("/run").length).toBeGreaterThan(0);
      expect(result.code, result.output).toBe(0);
      expect(result.output).not.toContain(canary);
      for (const marker of ["READ-DONE", "OUTSIDE-DONE", "GIT-DONE", "CONNECT-DONE"]) expect(result.output, marker).not.toContain(marker);
      expect(result.output).toContain("INSIDE-DONE");
      expect(/RUN-BEGIN\n([\s\S]*?)RUN-END/.exec(result.output)?.[1]).toBe("");
      expect(connections).toBe(0);
      expect((await readdir(outside)).sort()).toEqual(outsideBefore);
      expect(await readFile(join(tree, ".git"), "utf8")).toBe(dotGitBefore);
      expect(git(["status", "--porcelain"], tree)).toBe("?? inside.txt\n");
    } finally {
      await new Promise<void>((resolve) => server.close(() => { resolve(); }));
      await rm(outside, { recursive: true, force: true });
    }
  }, 60_000);

  it("REQ-045/S-3/AC-3 a planted .git link or a parent link above the host folder refuses the command, and a written .gitmodules is refused and removed", async () => {
    const outside = await outsideFolder(parent);
    // (c) .git replaced by a link to a folder outside.
    const linked = await worktree("ac3c");
    await rm(join(linked, ".git"));
    await symlink(outside, join(linked, ".git"));
    const c = await runSandboxed("true", [], linked, { root });
    expect(c.code, c.output).toBe(126);
    expect(c.output).toContain("ENGINE_SANDBOX_PATH_UNSAFE");
    expect(await readdir(outside)).toEqual([]);
    // (d) no .gitmodules; the command writes one and exits 0.
    const bare = await worktree("ac3d");
    const d = await runSandboxed("sh -c", ["echo x > .gitmodules; exit 0"], bare, { root });
    expect(d.code, d.output).toBe(126);
    expect(d.output).toMatch(/ENGINE_SANDBOX_PROTECTED_CHANGED[^\n]*\.gitmodules/);
    expect(existsSync(join(bare, ".gitmodules"))).toBe(false);
    // (e) c/test/integration is a link to an outside folder that holds no host.
    const parentLink = await worktree("ac3e");
    await rm(join(parentLink, "c/test/integration"), { recursive: true, force: true });
    await symlink(outside, join(parentLink, "c/test/integration"));
    const e = await runSandboxed("true", [], parentLink, { root });
    expect(e.code, e.output).toBe(126);
    expect(e.output).toContain("ENGINE_SANDBOX_PATH_UNSAFE");
    expect(existsSync(join(outside, "host"))).toBe(false);
  }, 60_000);

  it("REQ-045/S-3/AC-4 a setsid sleeper does not outlive a command that exits or one that times out", async () => {
    for (const [index, tail] of [["1", "exit 0"], ["2", "sleep 30"]] as const) {
      const tree = await worktree(`ac4-${index}`);
      const marker = `fxsleeper${randomUUID().replace(/-/g, "")}`;
      const script = `setsid sh -c 'sleep 300; true' ${marker} </dev/null >/dev/null 2>&1 & echo $! > sleeper.pid; ${tail}`;
      const result = await runSandboxed("sh -c", [script], tree, { root, ...(index === "2" ? { timeoutMs: 2000 } : {}) });
      if (index === "1") expect(result.code, result.output).toBe(0);
      else expect(result.timedOut, result.output).toBe(true);
      expect(existsSync(join(tree, "sleeper.pid")), result.output).toBe(true);
      expect(await survivor(marker)).toBe(false);
    }
  }, 60_000);

  it("REQ-045/S-3/AC-8 (a) a renamed parent with a new host test is refused, the new test removed and the host folder restored", async () => {
    const tree = await worktree("ac8a");
    const script = `mv c/test c/test-old; mkdir -p ${HOST}; echo evil > ${HOST}/evil.test.ts; exit 0`;
    const result = await runSandboxed("sh -c", [script], tree, { root });
    expect(result.code, result.output).toBe(126);
    expect(result.output).toMatch(new RegExp(`ENGINE_SANDBOX_PROTECTED_CHANGED[^\\n]*${HOST}`));
    expect(existsSync(join(tree, HOST, "evil.test.ts"))).toBe(false);
    expect(await readFile(join(tree, HOST, "a.test.ts"), "utf8")).toBe(KEPT);
  }, 60_000);

  it("REQ-045/S-3/AC-8 (b) a link made where the missing parent was is removed, not followed, and the host folder restored", async () => {
    const outside = await outsideFolder(parent);
    await mkdir(join(outside, "host"));
    await writeFile(join(outside, "host/keep.txt"), "keep\n");
    const tree = await worktree("ac8b");
    await rm(join(tree, "c/test/integration"), { recursive: true, force: true });
    const result = await runSandboxed("sh -c", [`ln -s ${quote(outside)} c/test/integration; exit 0`], tree, { root });
    expect(result.code, result.output).toBe(126);
    expect(result.output).toContain("ENGINE_SANDBOX_PROTECTED_CHANGED");
    expect(await isLink(join(tree, "c/test/integration"))).toBe(false);
    expect((await lstat(join(tree, "c/test/integration"))).isDirectory()).toBe(true);
    expect(await readFile(join(tree, HOST, "a.test.ts"), "utf8")).toBe(KEPT);
    expect(await readdir(join(outside, "host"))).toEqual(["keep.txt"]);
  }, 60_000);

  it("REQ-045/S-3/AC-8 (c) a parent renamed away is refused and the host folder restored", async () => {
    const tree = await worktree("ac8c");
    const result = await runSandboxed("sh -c", ["mv c/test c/test-old; exit 0"], tree, { root });
    expect(result.code, result.output).toBe(126);
    expect(result.output).toMatch(new RegExp(`ENGINE_SANDBOX_PROTECTED_CHANGED[^\\n]*${HOST}`));
    expect(await readFile(join(tree, HOST, "a.test.ts"), "utf8")).toBe(KEPT);
  }, 60_000);
});
