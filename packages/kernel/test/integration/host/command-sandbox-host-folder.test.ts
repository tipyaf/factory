import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as sandboxed from "../../../src/loop/sandboxed.ts";
import { PROJECT_FILES } from "../../support/story-repo.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

interface CommandResult {
  readonly code: number;
  readonly output: string;
}

const { runSandboxed } = sandboxed as unknown as {
  readonly runSandboxed: (line: string, extraArgs: readonly string[], worktree: string, options: { readonly root?: string; readonly scratch?: string }) => Promise<CommandResult>;
};

const HOST = "packages/kernel/test/integration/host";
const KEPT = "export const kept = 1;\n";
const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": PROJECT_FILES[".factory/project.yaml"] ?? "",
  ".factory/profiles/node-ts.yaml": 'format: 1\nrunners:\n  unit: { command: "pnpm vitest run {files}" }\n',
  [`${HOST}/k.test.ts`]: KEPT,
  "packages/kernel/test/unit/.keep": "",
};

let parent = "";
let root = "";
let worktree = "";

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

beforeAll(async () => {
  parent = await realpath(await mkdtemp(join(testTempRoot(), "fx-main-")));
  root = join(parent, "demo");
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  git(["init", "-q", "-b", "main"], root);
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "initial"], root);
  worktree = join(parent, "demo.worktrees", "W");
  git(["worktree", "add", "-q", "-b", "story", worktree], root);
});

afterAll(async () => {
  if (parent !== "") await rm(parent, { recursive: true, force: true });
});

/**
 * In a fresh repository `name` with no folder above the host folder, runs a command that makes those folders with a
 * symlink in place of `integration`, pointing to `x`, then writes a host test through it.
 */
async function plantedLinkAboveHost(name: string): Promise<{ readonly tree: string; readonly result: CommandResult }> {
  const bare = join(parent, name);
  await mkdir(join(bare, ".factory"), { recursive: true });
  await writeFile(join(bare, ".factory/project.yaml"), FILES[".factory/project.yaml"] ?? "");
  git(["init", "-q", "-b", "main"], bare);
  git(["add", "-A"], bare);
  git(["commit", "-q", "-m", "initial"], bare);
  const tree = join(parent, `${name}.worktrees`, "W");
  git(["worktree", "add", "-q", "-b", "story", tree], bare);
  const script = `mkdir -p packages/kernel/test x/host && ln -s ../../../x packages/kernel/test/integration && echo x > ${HOST}/a.test.ts`;
  return { tree, result: await runSandboxed("sh -c", [script], tree, { root: bare }) };
}

describe("REQ-026/S-7 a sandboxed command cannot write a host folder", () => {
  it("REQ-026/S-7/AC-6 writing, appending, making a folder in or renaming above the host folder fails, while the unit test folder stays writable", async () => {
    const host = join(worktree, HOST);
    const scripts = [
      `echo x > ${HOST}/a.test.ts`,
      `echo x >> ${HOST}/k.test.ts`,
      `mkdir ${HOST}/sub`,
      "mv packages/kernel/test/integration packages/kernel/test/i2",
    ];
    for (const script of scripts) {
      const result = await runSandboxed("sh -c", [script], worktree, { root });
      expect(result.code, script).not.toBe(0);
      expect(await readdir(host), script).toEqual(["k.test.ts"]);
      expect(await readFile(join(host, "k.test.ts"), "utf8"), script).toBe(KEPT);
    }
    const ok = await runSandboxed("sh -c", ["echo x > packages/kernel/test/unit/b.test.ts"], worktree, { root });
    expect(ok.code, ok.output).toBe(0);
    expect(existsSync(join(worktree, "packages/kernel/test/unit/b.test.ts"))).toBe(true);
  });

  it("REQ-026/S-7/AC-6 a symlink put in place of a missing folder above the host folder does not let a command write a host test", async () => {
    const { tree, result } = await plantedLinkAboveHost("bare");
    expect(result.code, result.output).not.toBe(0);
    expect(existsSync(join(tree, HOST, "a.test.ts"))).toBe(false);
  });
});

// Seatbelt refuses to create the missing folders above the host folder, so the command writes nothing at all; bwrap lets
// it write in its worktree and then removes the planted link, which leaves the file written through it in place.
describe.runIf(process.platform === "darwin")("REQ-026/S-7 a sandboxed command cannot write a host folder, on macOS", () => {
  it("REQ-026/S-7/AC-6 a symlink put in place of a missing folder above the host folder does not let a command write a host test, nor the folder it points to", async () => {
    const { tree, result } = await plantedLinkAboveHost("bare-darwin");
    expect(result.code, result.output).not.toBe(0);
    expect(existsSync(join(tree, HOST, "a.test.ts"))).toBe(false);
    expect(existsSync(join(tree, "x/host/a.test.ts"))).toBe(false);
  });
});
