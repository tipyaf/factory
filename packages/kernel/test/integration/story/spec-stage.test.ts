import { execFileSync } from "node:child_process";
import { closeSync, constants, openSync, renameSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { noFollowAnySupported, stageRequestFolder } from "../../../src/loop/spec-stage.ts";
import { git, PROJECT_FILES } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const REQ = ".factory/requests/REQ-010";
const UNSAFE = "SPEC_WRITE_COPY_UNSAFE";
const SCOPE = "SPEC_WRITE_SCOPE";
const PLATFORM = "this platform cannot open a file without following a link";
const CANARY = "CANARY-7b21";
const REPLACED = "REPLACED-4c19, another story of another length\n";
const O_NOFOLLOW_ANY = 0x20000000;
const DARWIN = process.platform === "darwin";

interface StagedProblem {
  readonly code: string;
  readonly message: string;
}

interface Staged {
  readonly files: readonly { readonly path: string; readonly bytes: Buffer }[];
  readonly problems: readonly StagedProblem[];
}

interface Hooks {
  beforeList?: (directory: string) => void;
  afterWalk?: () => void;
  afterRead?: () => void;
}

interface Fixture {
  /** The temporary folder holding the repository, the canary and the outside folder. */
  readonly parent: string;
  readonly root: string;
  readonly canary: string;
  /** A folder outside the repository holding a `S-1.md` whose text carries the canary. */
  readonly outside: string;
}

/** The files the spec writer left: one story changed, the request checklist added. */
const WRITTEN: Readonly<Record<string, string>> = {
  [`${REQ}/stories/S-1.md`]: `${PROJECT_FILES[`${REQ}/stories/S-1.md`] ?? ""}\nA sentence the agent added.\n`,
  [`${REQ}/checklists/specs.yaml`]: "format: 1\nstage: specs\ntarget: REQ-010\nitems: []\n",
};

const COMMITTED: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(PROJECT_FILES).filter(([path]) => path.startsWith(`${REQ}/`))),
  [`${REQ}/checklists/acceptance-S-1.yaml`]: "format: 1\nstage: acceptance\n",
  "README.md": "demo\n",
};

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** Runs `fn` with a fresh temporary directory of its own, so that no other test file sees the probe folders of this one (a shared tmpdir made the cleanup assertions race). */
async function withPrivateTmp(fn: () => Promise<void>): Promise<void> {
  const saved = process.env["TMPDIR"];
  const own = await realpath(await mkdtemp(join(tmpdir(), "fx-tmp-")));
  process.env["TMPDIR"] = own;
  try {
    await fn();
  } finally {
    if (saved === undefined) delete process.env["TMPDIR"];
    else process.env["TMPDIR"] = saved;
    await rm(own, { recursive: true, force: true });
  }
}

async function withRepo(fn: (fixture: Fixture) => Promise<void>): Promise<void> {
  await withPrivateTmp(() => inRepo(fn));
}

async function inRepo(fn: (fixture: Fixture) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-stage-"));
  try {
    const root = join(parent, "repo");
    await writeFiles(root, COMMITTED);
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await writeFiles(root, WRITTEN);
    const canary = join(parent, "canary.txt");
    await writeFile(canary, `${CANARY}\n`);
    const outside = join(parent, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "S-1.md"), `${PROJECT_FILES[`${REQ}/stories/S-1.md`] ?? ""}\n${CANARY}\n`);
    await fn({ parent, root, canary, outside });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** Every entry under `dir`, with its mode, size and time, `.git` left out. */
async function tree(dir: string): Promise<string[]> {
  const lines: string[] = [];
  for (const name of (await readdir(dir)).sort()) {
    if (name === ".git") continue;
    const path = join(dir, name);
    const info = await lstat(path);
    lines.push(`${path} ${String(info.mode)} ${String(info.size)} ${String(info.mtimeMs)}`);
    if (info.isDirectory()) lines.push(...(await tree(path)));
  }
  return lines;
}

async function contents(dir: string): Promise<string[]> {
  const lines: string[] = [];
  for (const name of (await readdir(dir)).sort()) lines.push(`${name} ${await readFile(join(dir, name), "utf8")}`);
  return lines;
}

/** This process's probe folders; other processes (guarded fx commands of tests running in parallel) probe in the same folder. */
async function probeFolders(): Promise<string[]> {
  return (await readdir(tmpdir())).filter((name: string) => name.startsWith(`fx-probe-${String(process.pid)}-`));
}

/** Records every hook call, then runs the given hook. */
function recorded(calls: string[], hooks: Hooks): Required<Hooks> {
  return {
    beforeList: (directory: string) => {
      calls.push(`beforeList ${directory}`);
      hooks.beforeList?.(directory);
    },
    afterWalk: () => {
      calls.push("afterWalk");
      hooks.afterWalk?.();
    },
    afterRead: () => {
      calls.push("afterRead");
      hooks.afterRead?.();
    },
  };
}

async function stage(worktree: string, hooks: Hooks, calls: string[], followAny?: boolean): Promise<Staged> {
  const options = { worktree, request: "REQ-010", hooks: recorded(calls, hooks) };
  const result: Staged = await stageRequestFolder(followAny === undefined ? options : { ...options, followAny });
  return result;
}

function problemLines(result: Staged): string[] {
  return result.problems.map((problem: StagedProblem) => `${problem.code} ${problem.message}`);
}

function expectProblem(result: Staged, code: string, text: string | RegExp): void {
  const lines = problemLines(result);
  const found = lines.filter((line: string) => line.startsWith(`${code} `) && (typeof text === "string" ? line.includes(text) : text.test(line)));
  expect(found, lines.join("\n")).not.toEqual([]);
}

function expectNothingLeaks(result: Staged, ...texts: readonly string[]): void {
  const record = JSON.stringify(result);
  for (const text of texts) {
    expect(record).not.toContain(text);
    for (const line of problemLines(result)) expect(line).not.toContain(text);
  }
}

/** Step 0 on a platform without the flag: the refusal alone, nothing listed, read or hooked. */
function expectPlatformRefusal(result: Staged, calls: readonly string[]): void {
  expect(result.files).toEqual([]);
  expect(problemLines(result)).toHaveLength(1);
  expectProblem(result, UNSAFE, PLATFORM);
  expect(calls).toEqual([]);
}

/** Moves `stories` out of the repository and puts a link to `target` in its place. */
function swapStories(fixture: Fixture, target: string): void {
  const stories = join(fixture.root, REQ, "stories");
  renameSync(stories, join(fixture.parent, "aside-stories"));
  symlinkSync(target, stories, "dir");
}

function swapStoriesBack(fixture: Fixture): void {
  const stories = join(fixture.root, REQ, "stories");
  unlinkSync(stories);
  renameSync(join(fixture.parent, "aside-stories"), stories);
}

/** On macOS: a file of a real folder opens with the flag, the same file through a linked folder is `ELOOP`, and `O_NOFOLLOW` added is `EINVAL`. */
async function expectDarwinFlags(): Promise<void> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-stage-flag-")));
  try {
    await mkdir(join(dir, "real"));
    await writeFile(join(dir, "real", "f"), "x");
    await symlink(join(dir, "real"), join(dir, "l"), "dir");
    const handle = await open(join(dir, "real", "f"), constants.O_RDONLY | O_NOFOLLOW_ANY);
    await handle.close();
    await expect(open(join(dir, "l", "f"), constants.O_RDONLY | O_NOFOLLOW_ANY)).rejects.toMatchObject({ code: "ELOOP" });
    await expect(open(join(dir, "real", "f"), constants.O_RDONLY | constants.O_NOFOLLOW | O_NOFOLLOW_ANY)).rejects.toMatchObject({ code: "EINVAL" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const SPEC_PATHS = ["request.md", "stories/S-1.md", "stories/S-2.md", "checklists/specs-S-1.yaml", "checklists/specs-S-2.yaml", "checklists/specs.yaml"].map(
  (path) => `${REQ}/${path}`,
);

describe("REQ-028/S-7 the spec writer's files are staged before the kernel reads one", () => {
  it("REQ-028/S-7/AC-6 the flag is probed with the flags the reads use", async () => {
    const first: boolean = await noFollowAnySupported();
    const second: boolean = await noFollowAnySupported();
    expect(second).toBe(first);
    expect(await probeFolders()).toEqual([]);
    if (DARWIN) {
      expect(first).toBe(true);
      await expectDarwinFlags();
    } else expect(first).toBe(false);
  });

  it("REQ-028/S-7/AC-3 a hidden, a linked and a hard-linked file are found by the walk, not by git, and none is read", async () => {
    await withRepo(async (fixture) => {
      const folder = join(fixture.root, REQ);
      await writeFile(join(folder, "stories", ".gitignore"), "*\n");
      await symlink(fixture.canary, join(folder, "stories", "S-9.md"));
      await link(fixture.canary, join(folder, "checklists", "specs-S-9.yaml"));
      const status = await run("git", ["status", "--porcelain", "-uall"], fixture.root);
      expect(status.stdout).not.toContain("stories/.gitignore");
      expect(status.stdout).not.toContain("stories/S-9.md");
      expect(status.stdout).toContain(`?? ${REQ}/checklists/specs-S-9.yaml`);
      const calls: string[] = [];
      const result = await stage(fixture.root, {}, calls);
      expectNothingLeaks(result, CANARY);
      if (DARWIN) {
        expect(result.files).toEqual([]);
        expectProblem(result, SCOPE, `${REQ}/stories/.gitignore is not one of the spec writer's writable paths`);
        expectProblem(result, UNSAFE, `${REQ}/stories/S-9.md is not a regular file of the request folder (link, hard link or other)`);
        expectProblem(result, UNSAFE, `${REQ}/checklists/specs-S-9.yaml is not a regular file of the request folder (link, hard link or other)`);
      } else expectPlatformRefusal(result, calls);
    });
  });

  it("REQ-028/S-7/AC-4 without a swap every accepted file comes back with its bytes, through a linked root too, and nothing is written", async () => {
    await withRepo(async (fixture) => {
      const via = join(fixture.parent, "via-link");
      await symlink(fixture.root, via, "dir");
      const expected: string[][] = [];
      for (const path of [...SPEC_PATHS].sort((a, b) => a.localeCompare(b))) expected.push([path, await readFile(join(fixture.root, path), "utf8")]);
      const before = await tree(fixture.parent);
      for (const worktree of [fixture.root, via]) {
        const calls: string[] = [];
        const result = await stage(worktree, {}, calls);
        if (DARWIN) {
          expect(problemLines(result)).toEqual([]);
          const staged = [...result.files].sort((a, b) => a.path.localeCompare(b.path)).map((file) => [file.path, file.bytes.toString("utf8")]);
          expect(staged).toEqual(expected);
          expect(staged.find(([path]) => path === `${REQ}/stories/S-1.md`)?.[1]).toBe(WRITTEN[`${REQ}/stories/S-1.md`]);
        } else expectPlatformRefusal(result, calls);
      }
      expect(await tree(fixture.parent)).toEqual(before);
      expect(await probeFolders()).toEqual([]);
    });
  });

  it("REQ-028/S-7/AC-4 a file or a folder swapped after the walk is not returned", async () => {
    const swaps: readonly { readonly name: string; readonly afterWalk: (fixture: Fixture) => void; readonly folderChanged: boolean }[] = [
      {
        name: "file for a link",
        afterWalk: (fixture) => {
          const path = join(fixture.root, REQ, "stories", "S-1.md");
          unlinkSync(path);
          symlinkSync(fixture.canary, path);
        },
        folderChanged: false,
      },
      { name: "folder for a link", afterWalk: (fixture) => { swapStories(fixture, fixture.outside); }, folderChanged: true },
      {
        name: "file for another file",
        afterWalk: (fixture) => {
          const path = join(fixture.root, REQ, "stories", "S-1.md");
          unlinkSync(path);
          writeFileSync(path, REPLACED);
        },
        folderChanged: false,
      },
    ];
    for (const swap of swaps) {
      await withRepo(async (fixture) => {
        const calls: string[] = [];
        const result = await stage(fixture.root, { afterWalk: () => { swap.afterWalk(fixture); } }, calls);
        expectNothingLeaks(result, CANARY, REPLACED);
        if (DARWIN) {
          expect(result.files, swap.name).toEqual([]);
          expectProblem(result, UNSAFE, /stories\/S-1\.md (is not the file the walk saw|could not be opened without following a link \(ELOOP\))/);
          if (swap.folderChanged) expectProblem(result, UNSAFE, "stories changed while it was read");
        } else expectPlatformRefusal(result, calls);
      });
    }
  });

  it("REQ-028/S-7/AC-4 a file swapped for a FIFO after the walk is not returned and does not hold the run", async () => {
    await withRepo(async (fixture) => {
      const path = join(fixture.root, REQ, "stories", "S-1.md");
      const calls: string[] = [];
      const running = stage(fixture.root, {
        afterWalk: () => {
          unlinkSync(path);
          execFileSync("mkfifo", [path]);
        },
      }, calls);
      const outcome = await Promise.race([running, new Promise<"pending">((resolve) => setTimeout(() => { resolve("pending"); }, 3000))]);
      if (outcome === "pending") {
        // Unblock the open stuck on the FIFO so that the run ends and the fixture can be removed.
        closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK));
        await running;
      }
      expect(outcome, "stageRequestFolder still pending after 3 s: the open of stories/S-1.md, a FIFO, blocks").not.toBe("pending");
      if (outcome === "pending") return;
      if (DARWIN) {
        expect(outcome.files).toEqual([]);
        expectProblem(outcome, UNSAFE, /stories\/S-1\.md (is not the file the walk saw|could not be opened without following a link \()/);
      } else expectPlatformRefusal(outcome, calls);
    });
  });

  it("REQ-028/S-7/AC-5 a folder swapped for a link before its listing, after the reads, or there and back, is never read", async () => {
    const runs: readonly { readonly name: string; readonly hooks: (fixture: Fixture) => Hooks; readonly expected: string }[] = [
      {
        name: "before the listing",
        hooks: (fixture) => {
          let done = false;
          return {
            beforeList: (directory: string) => {
              if (done || basename(directory) !== "stories") return;
              done = true;
              swapStories(fixture, fixture.outside);
            },
          };
        },
        expected: "stories/S-1.md could not be opened without following a link (ELOOP)",
      },
      {
        name: "after the reads",
        hooks: (fixture) => ({ afterRead: () => { swapStories(fixture, fixture.outside); } }),
        expected: "stories changed while it was read",
      },
      {
        name: "there and back",
        hooks: (fixture) => {
          let done = false;
          return {
            beforeList: (directory: string) => {
              if (done || basename(directory) !== "stories") return;
              done = true;
              swapStories(fixture, fixture.outside);
            },
            afterRead: () => {
              if (done) swapStoriesBack(fixture);
            },
          };
        },
        expected: "stories/S-1.md could not be opened without following a link (ELOOP)",
      },
    ];
    for (const item of runs) {
      await withRepo(async (fixture) => {
        const outsideBefore = await contents(fixture.outside);
        const calls: string[] = [];
        const result = await stage(fixture.root, item.hooks(fixture), calls);
        expectNothingLeaks(result, CANARY);
        expect(await contents(fixture.outside)).toEqual(outsideBefore);
        if (DARWIN) {
          expect(result.files, item.name).toEqual([]);
          expectProblem(result, UNSAFE, item.expected);
          if (item.name === "after the reads") expect(problemLines(result).filter((line: string) => line.includes("could not be opened"))).toEqual([]);
        } else expectPlatformRefusal(result, calls);
      });
    }
  });

  it("REQ-028/S-7/AC-5 without the flag nothing is listed or read, on every platform", async () => {
    await withRepo(async (fixture) => {
      const calls: string[] = [];
      const result = await stage(fixture.root, {}, calls, false);
      expectPlatformRefusal(result, calls);
      expect(calls.filter((call: string) => call.startsWith("beforeList"))).toEqual([]);
    });
  });
});
