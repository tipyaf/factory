import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVATE_ADDRESS, PRIVATE_PARTS } from "../../support/private-address.ts";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, PROJECT_FILES, redDone, stateFiles, STORY, TARGET, withStoryRepo, type FakeClaude, type StoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const PROJECT = ".factory/project.yaml";
const NO_REPLY = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  id: demo\n", "  id: demo\n  commit_addresses: no-reply\n") };
const ACCEPTED = "ada@example.com";
/** Keeps the git configuration of the computer from giving the identity that the repository lacks. */
const NO_GLOBAL = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const REASON = ["--reason", "tried again by hand", "--cause", "kernel"];

/** Each command that can end in a commit. */
const COMMANDS: readonly (readonly string[])[] = [
  ...["red", "green", "review", "fix", "land", "run", "arbitrate"].map((action) => ["story", action, TARGET]),
  ...["retry", "correct"].map((action) => ["story", action, TARGET, ...REASON]),
  ...["run", "check", "fix", "accept", "pr"].map((action) => ["request", action, "REQ-010"]),
  ["spec", "amend", TARGET, "--reason", "tried again by hand"],
  ...["write", "architect", "breakdown"].map((action) => ["spec", action, "REQ-010"]),
  ["design", "REQ-010"],
];

/** Gives the main checkout a bare `origin` holding `main`; returns its path. */
async function bareOrigin(repo: StoryRepo): Promise<string> {
  const bare = join(repo.root, "..", "origin.git");
  await git(["init", "-q", "--bare", "-b", "main", bare], repo.root);
  await git(["remote", "add", "origin", bare], repo.root);
  await git(["push", "-q", "origin", "main"], repo.root);
  return bare;
}

/** All that a refused command leaves alone: the branches here and on the origin, the worktrees, the files and the records. */
async function traces(repo: StoryRepo, origin: string): Promise<unknown> {
  return {
    refs: await git(["for-each-ref"], repo.root),
    pushed: await git(["for-each-ref"], origin),
    head: await git(["rev-parse", "HEAD"], repo.root),
    worktrees: await git(["worktree", "list", "--porcelain"], repo.root),
    status: await git(["status", "--porcelain", "--untracked-files=all"], repo.root),
    records: await stateFiles(repo.root),
  };
}

function expectRefused(result: RunResult, name: string): void {
  const output = result.stdout + result.stderr;
  expect(output, name).toContain("EMAIL_IDENTITY");
  expect(result.code, `${name}: ${output}`).toBe(1);
  expect(output, name).toContain("git config user.email");
  for (const part of PRIVATE_PARTS) expect(output, name).not.toContain(part);
  // The sample `<id>+<name>@…` and the mask are no addresses; one that git made up from the computer is.
  expect(output, name).not.toMatch(/[\w.%+-]@[\w-]/);
}

function failingAgent(repo: StoryRepo): Promise<FakeClaude> {
  return fakeClaude(join(repo.root, "..", "fake-none"), [{ exit: 1 }]);
}

/** Amends the story in `checkout` with a private identity; returns the result and the references before and after. */
async function amendPrivately(checkout: string): Promise<{ result: RunResult; before: string; after: string }> {
  await git(["config", "user.email", PRIVATE_ADDRESS], checkout);
  const story = join(checkout, STORY);
  await writeFile(story, (await readFile(story, "utf8")).replace("Double and half.\n", "Double and half, and more.\n"));
  const before = await git(["for-each-ref"], checkout);
  const result = await fx(["spec", "amend", TARGET, "--reason", "more numbers are needed"], checkout, NO_GLOBAL);
  return { result, before, after: await git(["for-each-ref"], checkout) };
}

describe("REQ-065/S-2 the identity of fx", () => {
  it("REQ-065/S-2/AC-3 each command that can commit refuses a private identity, then a missing one, before it does anything", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const origin = await bareOrigin(repo);
      const fake = await failingAgent(repo);
      const before = await traces(repo, origin);
      const refuseAll = async (identity: string): Promise<void> => {
        for (const args of COMMANDS) {
          const name = `${identity}: fx ${args.join(" ")}`;
          expectRefused(await fx(args, repo.root, { ...fake.env, ...NO_GLOBAL }), name);
          expect(await fake.calls(), name).toEqual([]);
          expect(await traces(repo, origin), name).toEqual(before);
        }
      };
      await git(["config", "user.email", PRIVATE_ADDRESS], repo.root);
      await refuseAll("private");
      await git(["config", "--unset", "user.email"], repo.root);
      await git(["config", "user.useConfigOnly", "true"], repo.root);
      await refuseAll("missing");
    }, NO_REPLY);
  });

  it("REQ-065/S-2/AC-3 refuses a private committer alone and a misspelled setting, leaves status alone, and goes on with an accepted identity", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const origin = await bareOrigin(repo);
      const none = await failingAgent(repo);
      const before = await traces(repo, origin);
      const green = ["story", "green", TARGET];

      await git(["config", "committer.email", PRIVATE_ADDRESS], repo.root);
      expectRefused(await fx(green, repo.root, none.env), "private committer");
      for (const args of [["story", "status", TARGET], ["design", "validate", "REQ-010"]]) {
        const other = await fx(args, repo.root, none.env);
        expect(other.stdout + other.stderr, args.join(" ")).not.toContain("EMAIL_IDENTITY");
      }
      await git(["config", "--unset", "committer.email"], repo.root);
      expect(await git(["config", "user.email"], repo.root)).toBe(ACCEPTED);

      const project = await readFile(join(repo.root, PROJECT), "utf8");
      await writeFile(join(repo.root, PROJECT), project.replace("no-reply", "noreply"));
      const misspelled = await fx(green, repo.root, none.env);
      expect(misspelled.stdout + misspelled.stderr).toContain("EMAIL_IDENTITY");
      expect(misspelled.stdout + misspelled.stderr).toContain("project.commit_addresses");
      expect(misspelled.code).toBe(1);
      await writeFile(join(repo.root, PROJECT), project);
      expect(await none.calls()).toEqual([]);
      expect(await traces(repo, origin)).toEqual(before);

      const red = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(green, repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await git(["rev-parse", "HEAD^"], worktree)).toBe(red);
    }, NO_REPLY);
  });

  it("REQ-065/S-2/AC-3 reads the setting of the project it works on, with a git folder outside the checkout and in a linked worktree", async () => {
    const amends: Record<string, Awaited<ReturnType<typeof amendPrivately>>> = {};
    await withStoryRepo(async (repo) => {
      const store = join(repo.root, "..", "store");
      await mkdir(store);
      await git(["init", "-q", "--separate-git-dir", join(store, "demo.git")], repo.root);
      amends["separate git folder"] = await amendPrivately(repo.root);
    }, NO_REPLY);
    // The main checkout has no setting: only the branch of the linked worktree does.
    for (const value of ["no-reply", "noreply"]) {
      await withStoryRepo(async (repo) => {
        const linked = join(repo.root, "..", "linked");
        await git(["worktree", "add", "-q", "-b", "spec", linked], repo.root);
        await writeFile(join(linked, PROJECT), NO_REPLY[PROJECT].replace("no-reply", value));
        await git(["commit", "-qam", "setting"], linked);
        amends[`linked worktree, ${value}`] = await amendPrivately(linked);
      });
    }
    // Every case is judged at once, so that one that commits does not hide another.
    const judged = Object.entries(amends).map(([name, { result, before, after }]) => {
      const output = result.stdout + result.stderr;
      return { name, code: result.code, refused: output.includes("EMAIL_IDENTITY"), leaked: PRIVATE_PARTS.some((part) => output.includes(part)), moved: after !== before };
    });
    const refusal = { code: 1, refused: true, leaked: false, moved: false };
    expect(judged).toEqual(["separate git folder", "linked worktree, no-reply", "linked worktree, noreply"].map((name) => ({ name, ...refusal })));
    const misspelled = amends["linked worktree, noreply"]?.result;
    expect(`${misspelled?.stdout ?? ""}${misspelled?.stderr ?? ""}`).toContain("project.commit_addresses");
  });
});
