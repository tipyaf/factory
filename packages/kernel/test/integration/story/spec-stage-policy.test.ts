import { symlinkSync, unlinkSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { stageRequestFolder } from "../../../src/loop/spec-stage.ts";
import { ARCHITECT_POLICY } from "../../../src/story/spec-stage.ts";
import { git } from "../../support/story-repo.ts";

const REQ = ".factory/requests/REQ-010";
const UNSAFE = "ARCH_WRITE_COPY_UNSAFE";
const SCOPE = "ARCH_WRITE_SCOPE";
const PLATFORM = "this platform cannot open a file without following a link in any component of its path (O_NOFOLLOW_ANY)";
const CANARY = "CANARY-9c1e";
const DARWIN = process.platform === "darwin";

interface StagedProblem {
  readonly code: string;
  readonly message: string;
}

interface Staged {
  readonly files: readonly { readonly path: string; readonly bytes: Buffer }[];
  readonly problems: readonly StagedProblem[];
}

interface Policy {
  readonly label: string;
  readonly code: string;
  readonly accepts: (path: string) => boolean;
}

interface Fixture {
  readonly root: string;
  readonly worktree: string;
  readonly canary: string;
}

/** The files a run of the architect left in its worktree, untracked. */
const LEFT: Readonly<Record<string, string>> = {
  [`${REQ}/architecture.md`]: "# Architecture of REQ-010\n\nOne module.\n",
  [`${REQ}/adr/P-1.md`]: "# P-1 Keep one module\n",
  [`${REQ}/checklists/architecture.yaml`]: "format: 1\nstage: architecture\ntarget: REQ-010\nitems: []\n",
};

const REQUEST_TEXT = "---\nformat: 1\nid: REQ-010\n---\n## Need\nNumbers.\n";

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** A repository with REQ-010's `request.md` committed and its architect worktree holding the files a run left. */
async function withWorktree(fn: (fixture: Fixture) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-arch-stage-")));
  try {
    const root = join(parent, "repo");
    await writeFiles(root, { [`${REQ}/request.md`]: REQUEST_TEXT, "README.md": "demo\n" });
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    const worktree = join(parent, "repo.worktrees", "REQ-010-architect");
    await git(["worktree", "add", "-q", "-b", "fx/REQ-010/architect", worktree], root);
    await writeFiles(worktree, LEFT);
    const canary = join(parent, "canary.txt");
    await writeFile(canary, `${CANARY}\n`);
    await fn({ root, worktree, canary });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

async function stage(worktree: string, options: { readonly policy?: Policy; readonly followAny?: boolean; readonly afterWalk?: () => void }): Promise<Staged> {
  const input = {
    worktree,
    request: "REQ-010",
    ...(options.followAny === undefined ? {} : { followAny: options.followAny }),
    ...(options.afterWalk === undefined ? {} : { hooks: { afterWalk: options.afterWalk } }),
  };
  const result: Staged = await (options.policy === undefined ? stageRequestFolder(input) : stageRequestFolder({ ...input, policy: options.policy }));
  return result;
}

function problemLines(result: Staged): string[] {
  return result.problems.map((problem: StagedProblem) => `${problem.code} ${problem.message}`);
}

function expectProblem(result: Staged, code: string, text: string): void {
  const lines = problemLines(result);
  expect(lines.filter((line: string) => line.startsWith(`${code} `) && line.includes(text)), lines.join("\n")).not.toEqual([]);
}

function expectNoCanary(result: Staged): void {
  for (const file of result.files) expect(file.bytes.toString("utf8")).not.toContain(CANARY);
  for (const line of problemLines(result)) expect(line).not.toContain(CANARY);
  expect(JSON.stringify(result)).not.toContain(CANARY);
}

/** Step 0 without the flag: the one platform refusal under the policy's code and label, and no file. */
function expectPlatformRefusal(result: Staged, code: string, label: string): void {
  expect(result.files).toEqual([]);
  const lines = problemLines(result);
  expect(lines, lines.join("\n")).toHaveLength(1);
  expect(lines[0]?.startsWith(`${code} ${PLATFORM}`), lines.join("\n")).toBe(true);
  expect(lines[0]?.endsWith(`so the ${label}'s files are not read`), lines.join("\n")).toBe(true);
}

/** Replaces `architecture.md` of the worktree by a symbolic link to the canary. */
function linkArchitecture(fixture: Fixture): void {
  const path = join(fixture.worktree, REQ, "architecture.md");
  unlinkSync(path);
  symlinkSync(fixture.canary, path);
}

describe("REQ-030/S-4 the architect's worktree is staged under its policy", () => {
  it("REQ-030/S-4/AC-2 without the flag the refusal carries the policy's code and label, and no file is read", async () => {
    await withWorktree(async (fixture) => {
      expectPlatformRefusal(await stage(fixture.worktree, { policy: ARCHITECT_POLICY, followAny: false }), UNSAFE, "architect");
      expectPlatformRefusal(await stage(fixture.worktree, { followAny: false }), "SPEC_WRITE_COPY_UNSAFE", "spec writer");
    });
  });

  it("REQ-030/S-4/AC-3 a clean worktree returns the request and the three files the architect left, with their bytes", async () => {
    await withWorktree(async (fixture) => {
      const result = await stage(fixture.worktree, { policy: ARCHITECT_POLICY });
      if (DARWIN) {
        expect(problemLines(result)).toEqual([]);
        const staged = [...result.files].sort((a, b) => a.path.localeCompare(b.path)).map((file) => [file.path, file.bytes.toString("utf8")]);
        const expected = Object.entries({ [`${REQ}/request.md`]: REQUEST_TEXT, ...LEFT }).sort(([a], [b]) => a.localeCompare(b));
        expect(staged).toEqual(expected);
      } else expectPlatformRefusal(result, UNSAFE, "architect");
    });
  });

  it("REQ-030/S-4/AC-3 a hidden file is out of scope and a link, there before the walk or put after it, is never read", async () => {
    await withWorktree(async (fixture) => {
      await writeFile(join(fixture.worktree, REQ, "adr", ".note"), "a note\n");
      const result = await stage(fixture.worktree, { policy: ARCHITECT_POLICY });
      if (DARWIN) {
        expect(result.files).toEqual([]);
        expectProblem(result, SCOPE, `${REQ}/adr/.note is not one of the architect's writable paths`);
      } else expectPlatformRefusal(result, UNSAFE, "architect");
    });
    await withWorktree(async (fixture) => {
      linkArchitecture(fixture);
      const result = await stage(fixture.worktree, { policy: ARCHITECT_POLICY });
      expectNoCanary(result);
      if (DARWIN) {
        expect(result.files).toEqual([]);
        expectProblem(result, UNSAFE, `${REQ}/architecture.md is not a regular file of the request folder (link, hard link or other)`);
      } else expectPlatformRefusal(result, UNSAFE, "architect");
    });
    await withWorktree(async (fixture) => {
      const result = await stage(fixture.worktree, { policy: ARCHITECT_POLICY, afterWalk: () => { linkArchitecture(fixture); } });
      expectNoCanary(result);
      if (DARWIN) {
        expect(result.files).toEqual([]);
        expectProblem(result, UNSAFE, `${REQ}/architecture.md could not be opened without following a link (ELOOP)`);
      } else expectPlatformRefusal(result, UNSAFE, "architect");
      expect(await readFile(fixture.canary, "utf8")).toBe(`${CANARY}\n`);
    });
  });
});
