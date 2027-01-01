import { appendFile, chmod, mkdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeLiveRun } from "../../../src/engine/live-files.ts";
import { readProcesses } from "../../../src/engine/process.ts";
import { clean } from "../../../src/loop/clean.ts";
import { takeLockIn } from "../../../src/state/held-lock.ts";
import { branchesLeft, branchOf, fileOf, INTEGRATION, itemLines, reflogOnlyCommit, signedReflogCommit, stateOf, withCleanRepo, type CleanRepo } from "../../support/clean-repo.ts";
import { hidingFilter, latin1File, processFilter } from "../../support/hiding-filter.ts";
import { duringListLockWait, watchListLock } from "../../support/list-lock.ts";
import { folderWithFile, lock } from "../../support/locked-folders.ts";
import { onCall, refOf, refsOf, scriptedGit } from "../../support/origin-repo.ts";
import { deadPid, leaseByHand, lines, output } from "../../support/schedule-guard.ts";
import { exists } from "../../support/schedule-lease.ts";
import { fx, git } from "../../support/story-repo.ts";

interface CleanDocument {
  readonly items: readonly { readonly kind: string; readonly name: string; readonly remove: boolean; readonly reason: string }[];
  readonly problems: readonly { readonly code: string; readonly message: string }[];
}

const TWO = { stories: ["S-1", "S-2"] } as const;
const ALL_BRANCHES = [branchOf("S-1"), branchOf("S-2"), INTEGRATION];

/** The worktree of S-1, with files that keep nothing: what tools leave in the exempt folders. */
async function usedWorktree(repo: CleanRepo): Promise<string> {
  const worktree = await repo.addWorktree("S-1");
  for (const folder of ["node_modules", ".vitest", ".fx"]) {
    await mkdir(join(worktree, folder));
    await writeFile(join(worktree, folder, "cache.txt"), "cache\n");
  }
  return worktree;
}

/** The commit of the local main branch and every ref of the remote. */
async function mainAndRemote(repo: CleanRepo): Promise<unknown> {
  return { main: await refOf(repo.root, "refs/heads/main"), remote: await refsOf(repo.origin.bare) };
}

/** The items reported as removed that are still there and that no problem names. */
async function wronglyRemoved(root: string, { items, problems }: CleanDocument): Promise<string[]> {
  const left = await branchesLeft(root);
  return items.filter(({ name, remove }) => remove && left.includes(name) && !problems.some(({ message }) => message.includes(name))).map(({ name }) => name);
}

async function liveFile(root: string, pid: number, start: string | null): Promise<void> {
  const problems = await writeLiveRun(root, {
    format: 1,
    name: "fx-0123456789ab-20261229t101112345z-00000001",
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "direct",
    started_at: "2026-12-29T10:11:12.345Z",
    time_limit_ms: 2_700_000,
    pid,
    process_start: start,
  });
  expect(problems).toEqual([]);
}

describe("fx clean", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("REQ-080/S-1/AC-1 lists the worktree with the commit of its reflog and the three branches, and changes nothing", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      const aside = await reflogOnlyCommit(worktree);
      const before = await stateOf(repo);

      const result = await fx(["clean"], repo.root);
      expect(result.code, output(result)).toBe(0);
      const items = itemLines(result.stdout);
      expect(items.filter((item) => item.verb === "keep")).toEqual([]);
      expect(items.map((item) => `${item.kind} ${basename(item.name)}`).sort()).toEqual(["integration-branch integration", "story-branch S-1", "story-branch S-2", "worktree REQ-010-S-1"]);
      expect(items.filter((item) => item.kind !== "worktree").map((item) => item.name).sort()).toEqual(ALL_BRANCHES);
      expect(items.find((item) => item.kind === "worktree")?.line).toContain(aside.slice(0, 7));
      expect(lines(result.stdout).at(-1)).toMatch(/nothing was removed/i);

      const json = await fx(["--json", "clean"], repo.root);
      expect(json.code, output(json)).toBe(0);
      const document = JSON.parse(json.stdout) as CleanDocument;
      expect(Object.keys(document).sort()).toEqual(["items", "problems"]);
      expect(document.problems).toEqual([]);
      expect(document.items.map((item) => item.remove)).toEqual([true, true, true, true]);
      expect(document.items.find((item) => item.kind === "worktree")?.reason).toContain(aside.slice(0, 7));

      expect(await stateOf(repo)).toEqual(before);
      expect(await exists(join(worktree, fileOf("S-1")))).toBe(true);

      // A signed commit in the reflog, where git is set to show the signatures.
      const signed = await signedReflogCommit(repo.root, worktree);
      const shown = await fx(["clean"], repo.root);
      expect(shown.code, output(shown)).toBe(0);
      const item = itemLines(shown.stdout).find(({ kind }) => kind === "worktree");
      expect(item?.verb, item?.line).toBe("remove");
      expect(item?.line).toContain(aside.slice(0, 7));
      expect(item?.line).toContain(signed.slice(0, 7));
    });
  });

  it("REQ-080/S-1/AC-1 any other argument is wrong usage, before the remote is asked, and removes nothing", async () => {
    await withCleanRepo(TWO, async (repo) => {
      await repo.origin.become("down");
      const before = await stateOf(repo);
      for (const args of [["zzz"], ["--force"], ["--apply", "zzz"]]) {
        const result = await fx(["clean", ...args], repo.root);
        expect(result.code, output(result)).toBe(2);
        expect(output(result), args.join(" ")).toContain("fx clean [--apply]");
        expect(output(result), args.join(" ")).not.toContain("CLEAN_REMOTE_UNKNOWN");
      }
      expect(await stateOf(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-1 the list runs no monitor and no lfs filter of the repository, and leaves the index of the worktree alone", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const index = await git(["rev-parse", "--path-format=absolute", "--git-path", "index"], worktree);
      const [monitor, filter] = [join(repo.root, "..", "monitor-ran"), join(repo.root, "..", "filter-ran")];
      const script = join(repo.root, "..", "monitor");
      await writeFile(script, `#!/bin/sh\ntouch '${monitor}'\nexit 1\n`, { mode: 0o755 });
      await git(["config", "core.fsmonitor", script], repo.root);
      await git(["config", "filter.lfs.clean", `touch '${filter}'; cat`], repo.root);
      // A machine may set the `process` of git-lfs for every repository, and git then ignores the `clean` above: these git
      // and `fx` read the configuration of the test repository only.
      vi.stubEnv("GIT_CONFIG_SYSTEM", "/dev/null");
      vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
      await appendFile(join(repo.root, ".git", "info", "attributes"), "*.ts filter=lfs\n");
      // A new date makes git read the file again, through the filter, and write the index.
      const touched = (at: string): Promise<void> => utimes(join(worktree, fileOf("S-1")), new Date(at), new Date(at));

      await touched("2026-01-01T00:00:00Z");
      await git(["status", "--porcelain"], worktree);
      expect([await exists(monitor), await exists(filter)], "a plain git status runs both").toEqual([true, true]);
      for (const file of [monitor, filter]) await rm(file);

      await touched("2026-01-02T00:00:00Z");
      const before = await readFile(index, "latin1");
      const result = await fx(["clean"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(itemLines(result.stdout).map((item) => item.verb)).toEqual(["remove", "remove", "remove", "remove"]);
      expect([await exists(monitor), await exists(filter)]).toEqual([false, false]);
      expect((await readFile(index, "latin1")) === before).toBe(true);
    });
  });
});

describe("fx clean --apply", () => {
  it("REQ-080/S-1/AC-2 removes the worktree and the three branches, with no actor declared", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      await reflogOnlyCommit(worktree);
      const before = await mainAndRemote(repo);
      const watch = await watchListLock(join(repo.root, "..", "watch"), worktree);

      const result = await fx(["clean", "--apply"], repo.root, { FX_ACTOR: "", ...watch.env });
      expect(result.code, output(result)).toBe(0);
      // It frees the lock once, after the removal: no other taker comes between the check and the removal.
      expect(await watch.freed()).toEqual(["gone"]);
      expect(await branchesLeft(repo.root)).toEqual([]);
      expect(await exists(worktree)).toBe(false);
      expect(await git(["worktree", "list", "--porcelain"], repo.root)).not.toContain("REQ-010-S-1");
      expect(await mainAndRemote(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-2 a story branch whose ref is locked stays with the integration branch, and the rest goes", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      const before = await mainAndRemote(repo);
      await writeFile(join(repo.root, ".git", "refs", "heads", `${branchOf("S-2")}.lock`), "");

      const result = await fx(["--json", "clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(1);
      const document = JSON.parse(result.stdout) as CleanDocument;
      const { problems } = document;
      expect(problems.map((problem) => problem.code)).toEqual(["CLEAN_FAILED"]);
      expect(problems[0]?.message).toContain(branchOf("S-2"));
      expect(await branchesLeft(repo.root)).toEqual([branchOf("S-2"), INTEGRATION]);
      expect(await wronglyRemoved(repo.root, document)).toEqual([]);
      expect(await exists(worktree)).toBe(false);
      expect(await mainAndRemote(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-2 a worktree whose folder cannot be deleted keeps its branch and the integration branch, and the rest goes", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      const before = await mainAndRemote(repo);
      const locked = folderWithFile(join(worktree, "node_modules", "locked"));
      lock(0o500, locked);

      const result = await fx(["--json", "clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(1);
      const document = JSON.parse(result.stdout) as CleanDocument;
      const { problems } = document;
      expect(problems.map((problem) => problem.code)).toEqual(["CLEAN_FAILED"]);
      expect(problems[0]?.message).toContain("REQ-010-S-1");
      expect(await exists(join(locked, "file"))).toBe(true);
      expect(await branchesLeft(repo.root)).toEqual([branchOf("S-1"), INTEGRATION]);
      expect(await wronglyRemoved(repo.root, document)).toEqual([]);
      expect(await mainAndRemote(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-3 keeps an ignored file written while the removal waits for the lock of the list of worktrees", async () => {
    await withCleanRepo({ stories: ["S-1"] }, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const file = join(worktree, ".env");

      const result = await duringListLockWait(repo.root, () => fx(["clean", "--apply"], repo.root), () => writeFile(file, "KEY=value\n"));
      expect(result.code, output(result)).toBe(0);
      expect(await readFile(file, "utf8")).toBe("KEY=value\n");
      const item = itemLines(result.stdout).find(({ kind }) => kind === "worktree");
      expect(item?.verb, output(result)).toBe("keep");
      expect(item?.line).toContain(".env");
      expect(await branchesLeft(repo.root)).toContain(branchOf("S-1"));
    });
  });

  it("REQ-080/S-1/AC-4 keeps a commit made on a detached HEAD while the removal waits for the lock", async () => {
    await withCleanRepo({ stories: ["S-1"] }, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      await git(["checkout", "-q", "--detach"], worktree);
      let made = "";

      const result = await duringListLockWait(repo.root, () => fx(["clean", "--apply"], repo.root), async () => {
        await git(["commit", "-q", "--allow-empty", "-m", "docs: on no branch"], worktree);
        made = await git(["rev-parse", "HEAD"], worktree);
      });
      expect(result.code, output(result)).toBe(0);
      expect(await exists(worktree), output(result)).toBe(true);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(made);
      const item = itemLines(result.stdout).find(({ kind }) => kind === "worktree");
      expect(item?.verb, output(result)).toBe("keep");
      expect(item?.line).toContain("its head moved");
    });
  });

  it("REQ-080/S-1/AC-2 a lock of the list of worktrees that stays held keeps the worktree and its branches, and says why", async () => {
    await withCleanRepo({ stories: ["S-1"] }, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const held = await takeLockIn(join(repo.root, ".git", "fx-locks"), "worktrees", 1000);
      expect(held).toBeDefined();
      try {
        const { problems } = await clean(repo.root, true, 200);
        expect(problems.map((problem) => problem.code)).toEqual(["CLEAN_FAILED"]);
        expect(problems[0]?.message).toContain("the lock of the list of worktrees is still held");
        expect(await exists(worktree)).toBe(true);
        expect(await branchesLeft(repo.root)).toEqual([branchOf("S-1"), INTEGRATION]);
      } finally {
        held?.release();
      }

      // A git that fails without a word, then one that is killed: each still gives a reason.
      const wordless = await scriptedGit(join(repo.root, "..", "wordless"), { before: onCall('*" worktree remove "*', "exit 3") });
      const refused = await fx(["clean", "--apply"], repo.root, wordless);
      expect(output(refused)).toContain(`${worktree} was not removed: git ended with code 3`);
      // Its filters are not known either, so none of its files is read.
      const killed = await scriptedGit(join(repo.root, "..", "killed"), { before: onCall('*" config --null --name-only "*', "kill -9 $$") });
      const kept = await fx(["clean", "--apply"], repo.root, killed);
      expect(itemLines(kept.stdout).find(({ kind }) => kind === "worktree")?.line, output(kept)).toContain("it cannot be checked: git config failed: git was killed by SIGKILL");
      expect(await exists(worktree)).toBe(true);
    });
  });

  it("REQ-080/S-1/AC-3 keeps each worktree that holds work kept nowhere else, with its branch, and names what keeps it", async () => {
    const edited = "export const n = 2;\n";
    const marked = (flag: string, story: string) => async (worktree: string): Promise<void> => {
      await git(["update-index", flag, fileOf(story)], worktree);
      await writeFile(join(worktree, fileOf(story)), edited);
    };
    const cases: Readonly<Record<string, { readonly make: (worktree: string) => Promise<unknown>; readonly named: string }>> = {
      "S-1": { make: (worktree) => writeFile(join(worktree, fileOf("S-1")), edited), named: fileOf("S-1") },
      "S-2": { make: (worktree) => writeFile(join(worktree, "notes.txt"), "mine\n"), named: "notes.txt" },
      "S-3": { make: (worktree) => writeFile(join(worktree, ".env"), "KEY=value\n"), named: ".env" },
      "S-4": { make: marked("--skip-worktree", "S-4"), named: fileOf("S-4") },
      "S-5": { make: marked("--assume-unchanged", "S-5"), named: fileOf("S-5") },
      "S-6": { make: (worktree) => git(["init", "-q", join(worktree, "node_modules", "dep")], worktree), named: "node_modules/dep" },
      "S-7": { make: (worktree) => git(["worktree", "lock", worktree], worktree), named: "lock" },
      // Git's output is cut at 64 MiB, and it has then said nothing of an error.
      "S-8": {
        make: async (worktree) => {
          await writeFile(join(worktree, fileOf("S-8")), Buffer.alloc(64 * 1024 * 1024 + 1));
          await git(["add", "--", fileOf("S-8")], worktree);
          await writeFile(join(worktree, fileOf("S-8")), edited);
        },
        named: "it cannot be checked: git cat-file failed: stdout maxbuffer length exceeded",
      },
    };
    await withCleanRepo({ stories: Object.keys(cases) }, async (repo) => {
      for (const [story, { make }] of Object.entries(cases)) await make(await repo.addWorktree(story));
      const before = await stateOf(repo);

      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      const items = itemLines(result.stdout);
      expect(items.filter((item) => item.verb === "remove")).toEqual([]);
      for (const [story, { named }] of Object.entries(cases)) {
        const item = items.find(({ kind, name }) => kind === "worktree" && basename(name) === `REQ-010-${story}`);
        expect(item?.line.toLowerCase(), story).toContain(named);
      }
      expect(await stateOf(repo)).toEqual(before);
      expect(await readFile(join(`${repo.root}.worktrees`, "REQ-010-S-4", fileOf("S-4")), "utf8")).toBe(edited);
      expect(await readFile(join(`${repo.root}.worktrees`, "REQ-010-S-3", ".env"), "utf8")).toBe("KEY=value\n");
      expect((await stat(join(`${repo.root}.worktrees`, "REQ-010-S-6", "node_modules", "dep", ".git"))).isDirectory()).toBe(true);
    });
  });

  // Each case: the driver, and what happens to the repository after a plain `git status` has stored the edit as unchanged.
  const HIDDEN: Readonly<Record<string, { readonly driver: string; readonly unset?: boolean; readonly at?: Date; readonly after?: readonly (readonly string[])[] }>> = {
    "a configured filter": { driver: "hide" },
    "a driver named lfs": { driver: "lfs" },
    "a filter taken away since": { driver: "hide", unset: true },
    "a file dated 1970, and every setting that trusts what git stored": {
      driver: "hide",
      unset: true,
      at: new Date(0),
      after: [["config", "core.ignoreStat", "true"], ["config", "core.checkStat", "minimal"], ["config", "core.trustctime", "false"], ["config", "core.splitIndex", "true"], ["update-index", "--split-index"]],
    },
  };

  for (const [what, { driver, unset, at, after }] of Object.entries(HIDDEN)) {
    it(`REQ-080/S-1/AC-3 keeps a worktree with a hidden edit and runs no filter: ${what}`, async () => {
      // A machine may set the `process` of git-lfs for every repository: these git and `fx` read the test repository only.
      vi.stubEnv("GIT_CONFIG_SYSTEM", "/dev/null");
      vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
      await withCleanRepo(TWO, async (repo) => {
        const worktree = await repo.addWorktree("S-1");
        const hide = await hidingFilter(repo.root, "*.ts", driver);
        const hidden = await hide.edit(worktree, fileOf("S-1"), at);
        await hide.plainStatus(worktree);
        if (unset === true) await hide.unset();
        for (const args of after ?? []) await git(args, worktree);
        await writeFile(join(worktree, "notes.txt"), "mine\n");
        await writeFile(join(worktree, ".env"), "KEY=value\n");

        for (const args of [["clean"], ["clean", "--apply"]]) {
          const result = await fx(args, repo.root);
          expect(result.code, output(result)).toBe(0);
          const item = itemLines(result.stdout).find(({ kind }) => kind === "worktree");
          expect(item?.verb, output(result)).toBe("keep");
          for (const named of [fileOf("S-1"), "notes.txt", ".env"]) expect(item?.line).toContain(named);
          expect(item?.line).toContain("every filter off");
          expect(await hide.ran(), args.join(" ")).toBe(false);
          expect(await readFile(join(worktree, fileOf("S-1")), "utf8")).toBe(hidden);
        }
        expect(await branchesLeft(repo.root)).toEqual([branchOf("S-1"), INTEGRATION]);
      });
    });
  }

  it("REQ-080/S-1/AC-3 removes a worktree whose files a filter does not change, and runs no filter to do it", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const config = join(repo.root, "..", "gitconfig");
      const seen = await processFilter(config, repo.root, "*.ts");
      const mark = join(repo.root, "..", "param-ran");
      await appendFile(join(repo.root, ".git", "info", "attributes"), "*.json filter=param\n");
      // A new date makes git read the file again, through the filter if one is on.
      for (const file of [fileOf("S-1"), "tsconfig.json"]) await utimes(join(worktree, file), new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
      // The settings of a calling `git -c` win over those of the environment.
      const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_PARAMETERS: `'filter.param.clean=touch ${mark}; cat'` };

      const result = await fx(["clean", "--apply"], repo.root, env);
      expect(result.code, output(result)).toBe(0);
      expect(await exists(worktree), output(result)).toBe(false);
      expect([await seen.ran(), await exists(mark)]).toEqual([false, false]);
    });
  });

  it("REQ-080/S-1/AC-3 keeps a worktree with a change of mode that core.fileMode hides", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      await git(["config", "core.fileMode", "false"], repo.root);
      await chmod(join(worktree, fileOf("S-1")), 0o755);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(itemLines(result.stdout).find(({ kind }) => kind === "worktree")?.line).toContain(fileOf("S-1"));
      expect(await exists(worktree)).toBe(true);
    });
  });

  it("REQ-080/S-1/AC-3 keeps a worktree with a hidden edit of a file whose name is not UTF-8, and runs no filter", async (context) => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      const name = await latin1File(worktree, "a b\n");
      // APFS refuses the name; the Linux job of CI runs this.
      if (name === undefined) return context.skip();
      await git(["add", "-A"], worktree);
      const hide = await hidingFilter(repo.root, name);
      const hidden = await hide.edit(worktree, name);
      for (const args of [["clean"], ["clean", "--apply"]]) {
        const result = await fx(args, repo.root);
        expect(result.code, output(result)).toBe(0);
        expect(itemLines(result.stdout).find(({ kind }) => kind === "worktree")?.verb, output(result)).toBe("keep");
        expect(await hide.ran(), args.join(" ")).toBe(false);
      }
      expect(await readFile(Buffer.concat([Buffer.from(`${worktree}/`), name]), "utf8")).toBe(hidden);
    });
  });

  it("REQ-080/S-1/AC-4 an integration branch alone at the tip of the remote main branch stays: no story of its request landed", async () => {
    await withCleanRepo(TWO, async (repo) => {
      await git(["branch", "fx/REQ-012/integration", "main"], repo.root);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await branchesLeft(repo.root)).toEqual(["fx/REQ-012/integration"]);
    });
  });

  it("REQ-080/S-1/AC-4 a branch at the tip of the remote main branch with no landing merge stays, with the integration branch of its request", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const started = ["fx/REQ-011/S-1", "fx/REQ-011/integration"];
      for (const name of started) await git(["branch", name, "main"], repo.root);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await branchesLeft(repo.root)).toEqual(started);
    });
  });

  it("REQ-080/S-1/AC-3 keeps the branches of a request that is merged into the local main branch only", async () => {
    await withCleanRepo({ ...TWO, pushed: false }, async (repo) => {
      const before = await stateOf(repo);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      const items = itemLines(result.stdout);
      expect(items.map((item) => `${item.verb} ${item.name}`).sort()).toEqual(ALL_BRANCHES.map((name) => `keep ${name}`));
      expect(await stateOf(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-5 a remote that does not answer, then one ahead of what was fetched, removes nothing", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      await repo.origin.become("down");
      const before = await stateOf(repo);
      const unknown = await fx(["clean", "--apply"], repo.root);
      expect(unknown.code, output(unknown)).toBe(1);
      expect(output(unknown)).toContain("CLEAN_REMOTE_UNKNOWN");
      expect(await stateOf(repo)).toEqual(before);

      await repo.origin.become("up");
      const killed = await scriptedGit(join(repo.root, "..", "killed"), { before: onCall('*" ls-remote "*', "kill -9 $$") });
      const unanswered = await fx(["clean", "--apply"], repo.root, killed);
      expect(output(unanswered)).toContain("CLEAN_REMOTE_UNKNOWN origin does not give the commit of main: git was killed by SIGKILL");

      const ahead = await repo.origin.advance({ "ahead.txt": "ahead\n" });
      const advanced = await stateOf(repo);
      const unfetched = await fx(["clean", "--apply"], repo.root);
      expect(unfetched.code, output(unfetched)).toBe(1);
      expect(output(unfetched)).toContain("CLEAN_REMOTE_UNFETCHED");
      expect(output(unfetched)).toContain("git fetch");
      expect(await stateOf(repo)).toEqual(advanced);
      expect(await exists(join(worktree, fileOf("S-1")))).toBe(true);
      expect(await refOf(repo.root, `${ahead}^{commit}`), "the program fetches nothing").toBeUndefined();
    });
  });

  it("REQ-080/S-1/AC-6 is refused inside an agent run, then beside a live run, and removes nothing", async () => {
    await withCleanRepo(TWO, async (repo) => {
      await usedWorktree(repo);
      const before = await stateOf(repo);
      const agent = await fx(["clean", "--apply"], repo.root, { FX_AGENT_RUN: "1" });
      expect(agent.code, output(agent)).toBe(1);
      expect(output(agent)).toContain("ACTOR_AGENT_RUN");
      expect(await stateOf(repo)).toEqual(before);

      // Where the process table cannot be read the start is unknown: the run cannot be told, which refuses too.
      const start = (await readProcesses())?.find((row) => row.pid === process.pid)?.start ?? null;
      await liveFile(repo.root, process.pid, start);
      const live = await fx(["clean", "--apply"], repo.root);
      expect(live.code, output(live)).toBe(1);
      expect(output(live)).toContain("CLEAN_RUN_LIVE");
      expect(await stateOf(repo)).toEqual(before);
    });
  });

  it("REQ-080/S-1/AC-6 a live file of a process that has ended does not refuse it", async () => {
    await withCleanRepo(TWO, async (repo) => {
      await liveFile(repo.root, await deadPid(), null);
      const result = await fx(["clean", "--apply"], repo.root);
      expect(result.code, output(result)).toBe(0);
      expect(await branchesLeft(repo.root)).toEqual([]);
    });
  });

  it("REQ-080/S-1/AC-3 keeps a file written while an earlier worktree is removed, and does not hide the files of a worktree with a nested repository", async () => {
    await withCleanRepo(TWO, async (repo) => {
      await repo.addWorktree("S-1");
      const file = join(await repo.addWorktree("S-2"), ".env");
      // The ignored file of S-2 appears when git starts to remove the worktree of S-1.
      const env = await scriptedGit(join(repo.root, "..", "bin"), { before: onCall('*" worktree remove "*REQ-010-S-1*', `echo KEY=value > '${file}'`) });
      const result = await fx(["clean", "--apply"], repo.root, env);
      expect.soft(await readFile(file, "utf8").catch(() => "deleted"), output(result)).toBe("KEY=value\n");
      expect.soft(await branchesLeft(repo.root)).toEqual([branchOf("S-2"), INTEGRATION]);
    });

    await withCleanRepo(TWO, async (repo) => {
      const worktree = await repo.addWorktree("S-1");
      await writeFile(join(worktree, fileOf("S-1")), "export const n = 2;\n");
      await git(["init", "-q", join(worktree, "node_modules", "dep")], worktree);
      const result = await fx(["clean"], repo.root);
      const item = itemLines(result.stdout).find(({ kind }) => kind === "worktree");
      expect(item?.verb, output(result)).toBe("keep");
      expect(item?.line).toContain("node_modules/dep");
      // It names the modified file, or says that the files were not checked.
      expect(item?.line.includes(fileOf("S-1")) === true || /cannot be checked|not checked/.test(item?.line ?? ""), item?.line).toBe(true);
    });
  });

  it("REQ-080/S-1/AC-6 an unfinished sync, then a running scheduler, refuses it from a story worktree as from the main checkout", async () => {
    await withCleanRepo(TWO, async (repo) => {
      const worktree = await usedWorktree(repo);
      const before = await stateOf(repo);
      const sync = join(repo.root, ".fx", "sync");
      const refusedFrom = async (cwd: string, why: string): Promise<void> => {
        const result = await fx(["clean", "--apply"], cwd);
        expect.soft(result.code, `${why}: ${output(result)}`).not.toBe(0);
        expect(await stateOf(repo), why).toEqual(before);
      };

      await mkdir(sync, { recursive: true });
      await refusedFrom(repo.root, "a sync, from the main checkout");
      await refusedFrom(worktree, "a sync, from the worktree");
      await rm(sync, { recursive: true });

      await leaseByHand(repo.root, process.pid);
      await refusedFrom(repo.root, "a scheduler, from the main checkout");
      await refusedFrom(worktree, "a scheduler, from the worktree");
    });
  });
});
