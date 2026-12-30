import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as worktreeGit from "../../../src/story/worktree-git.ts";

/** The worktree's `.git` entry as read without following a link; `undefined` when it does not exist. */
type DotGit = { readonly kind: "file"; readonly text: string } | { readonly kind: "link" | "folder" } | undefined;

interface CheckInput {
  readonly root: string;
  readonly worktree: string;
  readonly dotGit: DotGit;
  readonly gitDir: string | undefined;
  readonly backPointer: string | undefined;
}

const GOOD: CheckInput = {
  root: "/r",
  worktree: "/r.worktrees/W",
  dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W\n" },
  gitDir: "/r/.git/worktrees/W",
  backPointer: "/r.worktrees/W/.git",
};

const { worktreeGitProblems, worktreeOf } = worktreeGit as unknown as {
  readonly worktreeGitProblems: (input: CheckInput) => readonly Problem[];
  readonly worktreeOf: (path: string) => { readonly root: string; readonly worktree: string } | undefined;
};

function problems(input: CheckInput): readonly Problem[] {
  return worktreeGitProblems(input);
}

describe("REQ-026/S-6 only a worktree's own repository passes the check", () => {
  it("REQ-026/S-6/AC-3 the worktree's own repository has no problem", () => {
    expect(problems(GOOD)).toEqual([]);
    expect(problems({ ...GOOD, dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W" } })).toEqual([]);
  });

  it("REQ-026/S-6/AC-3 a redirected, rewritten or replaced .git is one WORKTREE_GIT_TAMPERED problem", () => {
    const cases: Record<string, CheckInput> = {
      "gitDir inside the worktree": { ...GOOD, gitDir: "/r.worktrees/W/x" },
      "gitDir the main repository": { ...GOOD, gitDir: "/r/.git" },
      "back pointer elsewhere": { ...GOOD, backPointer: "/elsewhere/.git" },
      "no gitDir": { ...GOOD, gitDir: undefined },
      "a second line": { ...GOOD, dotGit: { kind: "file", text: "gitdir: /r/.git/worktrees/W\n[core]\n" } },
      "a link": { ...GOOD, dotGit: { kind: "link" } },
      "a folder": { ...GOOD, dotGit: { kind: "folder" } },
      missing: { ...GOOD, dotGit: undefined },
    };
    for (const [name, input] of Object.entries(cases)) {
      const found = problems(input);
      expect(found.map((problem) => problem.code), name).toEqual(["WORKTREE_GIT_TAMPERED"]);
      expect(found[0]?.message, name).toContain("/r.worktrees/W");
    }
  });

  it("REQ-026/S-6/AC-3 worktreeOf places a folder in its worktree, and nothing else", () => {
    expect(worktreeOf("/p/repo.worktrees/REQ-1-S-1/packages")).toEqual({ root: "/p/repo", worktree: "/p/repo.worktrees/REQ-1-S-1" });
    expect(worktreeOf("/p/repo")).toBeUndefined();
    expect(worktreeOf("/p/.worktrees/W")).toBeUndefined();
  });
});

const { worktreeListUse } = worktreeGit;

describe("REQ-083/S-3 the commands that change the list of worktrees are known", () => {
  it("REQ-083/S-3/AC-3 options before the git command do not hide it, with their values", () => {
    const safe = ["--no-optional-locks", "--no-replace-objects", ...worktreeGit.gitSafetyArgs("/dev/null")];
    expect(worktreeListUse([...safe, "worktree", "remove", "--", "/r.worktrees/W"])).toEqual({ kind: "remove", path: "/r.worktrees/W" });
    expect(worktreeListUse(["-C", "/r", "worktree", "add", "/r.worktrees/W"])).toEqual({ kind: "always" });
    expect(worktreeListUse([...safe, "branch", "-D", "fx/b"])).toEqual({ kind: "branch", name: "fx/b" });
    expect(worktreeListUse(["-c", "worktree", "prune"])).toBeUndefined();
    expect(worktreeListUse(["-C", "branch", "-D", "fx/b"])).toBeUndefined();
    expect(worktreeListUse(safe)).toBeUndefined();
  });
});

interface NestedInput {
  readonly worktree: string;
  readonly nestedGitPaths: readonly string[];
  readonly gitmodules: string | undefined;
  readonly rootGitmodules: string | undefined;
}

const { gitSafetyArgs, nestedRepoProblems, worktreeProtectedPaths } = worktreeGit as unknown as {
  readonly gitSafetyArgs: (hooksDir: string) => readonly string[];
  readonly nestedRepoProblems: (input: NestedInput) => readonly Problem[];
  readonly worktreeProtectedPaths: (input: { readonly root: string; readonly worktree: string; readonly hooksDir: string }) => readonly string[];
};

const MODULES = '[submodule "s"]\n\tpath = s\n\turl = ../s\n';
const CLEAN: NestedInput = { worktree: "/r.worktrees/W", nestedGitPaths: [], gitmodules: undefined, rootGitmodules: undefined };

describe("REQ-026/S-8 the kernel's git runs nothing a worktree names", () => {
  it("REQ-026/S-8/AC-1 gitSafetyArgs points the hooks to the given folder and turns off the monitor and LFS", () => {
    expect(gitSafetyArgs("/r/.githooks")).toEqual([
      "-c",
      "core.hooksPath=/r/.githooks",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "filter.lfs.process=",
      "-c",
      "filter.lfs.smudge=",
      "-c",
      "filter.lfs.clean=",
      "-c",
      "filter.lfs.required=false",
    ]);
  });

  it("REQ-026/S-8/AC-2 a worktree without nested repositories or with the main checkout's .gitmodules has no problem", () => {
    expect(nestedRepoProblems(CLEAN)).toEqual([]);
    expect(nestedRepoProblems({ ...CLEAN, gitmodules: MODULES, rootGitmodules: MODULES })).toEqual([]);
  });

  it("REQ-026/S-8/AC-2 a nested .git or an unexpected .gitmodules is one WORKTREE_NESTED_REPO problem", () => {
    const cases: Record<string, NestedInput> = {
      "nested .git folder": { ...CLEAN, nestedGitPaths: ["/r.worktrees/W/sub/.git"] },
      "nested .git file": { ...CLEAN, nestedGitPaths: ["/r.worktrees/W/a/b/.git"] },
      "no .gitmodules in the main checkout": { ...CLEAN, gitmodules: MODULES },
      "a different .gitmodules": { ...CLEAN, gitmodules: MODULES, rootGitmodules: '[submodule "t"]\n\tpath = t\n' },
    };
    for (const [name, input] of Object.entries(cases)) {
      const found = nestedRepoProblems(input);
      expect(found.map((problem) => problem.code), name).toEqual(["WORKTREE_NESTED_REPO"]);
      expect(found[0]?.message, name).toContain("/r.worktrees/W");
    }
  });

  it("REQ-026/S-8/AC-3 the protected paths hold .gitmodules and the worktree's copy of a hooks folder of the main checkout", () => {
    const paths = (hooksDir: string): readonly string[] => worktreeProtectedPaths({ root: "/r", worktree: "/r.worktrees/W", hooksDir });
    expect(paths("/r/.githooks")).toEqual(["/r.worktrees/W/.gitmodules", "/r.worktrees/W/.githooks"]);
    expect(paths("/r/tools/hooks")).toEqual(["/r.worktrees/W/.gitmodules", "/r.worktrees/W/tools/hooks"]);
  });

  it("REQ-026/S-8/AC-3 a hooks folder under .git, outside the root or /dev/null adds no path", () => {
    for (const hooksDir of ["/r/.git/hooks", "/h/hooks", "/dev/null"]) {
      expect(worktreeProtectedPaths({ root: "/r", worktree: "/r.worktrees/W", hooksDir }), hooksDir).toEqual(["/r.worktrees/W/.gitmodules"]);
    }
  });
});
