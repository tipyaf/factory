import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StoryContext } from "../../../src/loop/story-context.ts";
import { runStoryTests } from "../../../src/loop/story-tests.ts";
import { readLoopConfig } from "../../../src/story/config.ts";

const TEST_FILE = "c/test/unit/a.test.ts";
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
  "",
].join("\n");
// A runner that reports every test as passed; with `write.flag` in the worktree it also writes a protected path and still exits 0.
const RUNNER = [
  'for arg in "$@"; do case "$arg" in --outputFile.json=*) out="${arg#*=}" ;; esac; done',
  `printf '{"testResults":[{"name":"%s","status":"passed","assertionResults":[{"title":"t","status":"passed"}]}]}' "$PWD/${TEST_FILE}" > "$out"`,
  "if [ -f write.flag ]; then echo x > .gitmodules; fi",
  "exit 0",
  "",
].join("\n");
const FILES: Readonly<Record<string, string>> = {
  ".factory/project.yaml": PROJECT,
  ".factory/profiles/node-ts.yaml": 'format: 1\nrunners:\n  unit: { command: "sh run.sh {files}" }\n',
  "run.sh": RUNNER,
  [TEST_FILE]: "export const kept = 1;\n",
};

let parent = "";
let root = "";

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], { cwd, stdio: "ignore" });
}

describe.runIf(process.platform === "linux")("REQ-054/S-1 a refusal of the kernel over a good report", () => {
  beforeAll(async () => {
    parent = await realpath(await mkdtemp(join(await realpath(tmpdir()), "fx-b054-")));
    root = join(parent, "demo");
    for (const [path, text] of Object.entries(FILES)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    git(["init", "-q", "-b", "main"], root);
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "init"], root);
  });

  afterAll(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it("REQ-054/S-1/AC-2 a test command that writes a protected path is refused, whatever its report says", async () => {
    const worktree = join(parent, "demo.worktrees", "W");
    git(["worktree", "add", "-q", "-b", "w", worktree], root);
    const context = { root, componentPath: "c", config: readLoopConfig(PROJECT) } as unknown as StoryContext;

    const clean = await runStoryTests(context, worktree, [TEST_FILE]);
    expect(clean.refused, clean.output).toEqual([]);
    expect(clean.results).toEqual([{ file: TEST_FILE, tests: [{ title: "t", status: "passed" }] }]);

    await writeFile(join(worktree, "write.flag"), "");
    const run = await runStoryTests(context, worktree, [TEST_FILE]);
    expect(run.results).toEqual([]);
    expect(run.refused.map((item) => item.code)).toEqual(["TEST_RUN_REFUSED"]);
    expect(run.refused[0]?.message).toContain("ENGINE_SANDBOX_PROTECTED_CHANGED");
    expect(existsSync(join(worktree, ".gitmodules"))).toBe(false);
  });
});
