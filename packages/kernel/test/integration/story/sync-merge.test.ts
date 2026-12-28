import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import { CHECKOUT_GATES, FETCH, linesOf, MERGE, notOnce, onCall, scriptedGit, SYNC_FOLDER, withOrigin } from "../../support/origin-repo.ts";
import { output } from "../../support/schedule-guard.ts";
import { age, toPr, withRunRepo } from "../../support/schedule-run.ts";
import { gateLine, put, stepLine, text } from "../../support/schedule-state.ts";
import { endWithin, tableEnv, until, withProcesses } from "../../support/signals.ts";
import { stateFiles } from "../../support/state-branch.ts";
import { fx, git, STEPS, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AT_00 = '{"at":"2026-12-12T10:00:00Z","stage":"specs","target":"REQ-010/S-1","result":"pass"}\n';
const AT_01 = '{"at":"2026-12-12T10:01:00Z","stage":"build","target":"REQ-010/S-1","result":"pass"}\n';
const AT_02 = '{"at":"2026-12-12T10:02:00Z","stage":"specs","target":"REQ-010/S-2","result":"pass"}\n';

describe("REQ-020/S-4 fx state sync merges extended records", () => {
  it("REQ-020/S-4/AC-3 keeps both sides' records, those of main first", async () => {
    await withStoryRepo(async (repo) => {
      await writeFile(join(repo.root, GATES), AT_00);
      await git(["commit", "-q", "-am", "state: one record"], repo.root);

      const bare = join(repo.root, "..", "origin.git");
      const other = join(repo.root, "..", "other");
      await git(["clone", "-q", "--bare", repo.root, bare], repo.root);
      await git(["remote", "add", "origin", bare], repo.root);
      await git(["clone", "-q", bare, other], repo.root);
      await git(["config", "user.name", "Ada"], other);
      await git(["config", "user.email", "ada@example.com"], other);
      await writeFile(join(other, GATES), AT_00 + AT_02);
      await git(["commit", "-q", "-am", "ahead"], other);
      await git(["push", "-q", "origin", "main"], other);
      await git(["fetch", "-q", "origin"], repo.root);
      const target = await git(["rev-parse", "HEAD"], other);

      await writeFile(join(repo.root, GATES), AT_00 + AT_01);

      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await readFile(join(repo.root, GATES), "utf8")).toBe(AT_00 + AT_02 + AT_01);
      expect(result.stdout + result.stderr).toContain(`merged ${GATES}: 1 local records not on origin/main`);
    });
  });
});

const BUILD_CHECKLIST = ".factory/requests/REQ-010/checklists/build-S-1.yaml";
const CHECKLIST_TEXT = "format: 1\nstage: build\ntarget: REQ-010/S-1\nitems: []\n";
const UNFINISHED = "SYNC_UNFINISHED";
const NO_CLAUDE = { FX_CLAUDE_BIN: "/nonexistent/claude" };

interface Behind {
  readonly target: string;
  /** The texts of the uncommitted files, by path. */
  readonly local: Readonly<Record<string, string>>;
  /** Every record of the checkout and of `origin`, by file. */
  readonly records: Readonly<Record<string, readonly string[]>>;
  /** Puts the checkout back as it was: behind, not fetched, its files not committed, no sync begun. */
  reset(): Promise<void>;
}

/** Uncommitted records in two files, a build checklist that `origin` has too, and one commit on `origin` that adds a record to each file. */
async function behind(root: string): Promise<Behind> {
  const base = await git(["rev-parse", "HEAD"], root);
  const committed: Record<string, string> = {};
  for (const path of [GATES, STEPS]) committed[path] = await git(["show", `HEAD:${path}`], root).then((shown) => `${shown}\n`, () => "");
  const line = (record: Readonly<Record<string, unknown>>): string => `${JSON.stringify(record)}\n`;
  const local: Readonly<Record<string, string>> = {
    [GATES]: (await text(root, GATES)) + line(gateLine("build", "REQ-010/S-1", "pass")),
    [STEPS]: (await text(root, STEPS).catch(() => "")) + line(stepLine("REQ-010/S-1", "reviewed")) + line(stepLine("REQ-010/S-2", "reviewed")),
    [BUILD_CHECKLIST]: CHECKLIST_TEXT,
  };
  const remote: Readonly<Record<string, string>> = {
    [GATES]: (committed[GATES] ?? "") + line(gateLine("build", "REQ-010/S-2", "pass")),
    [STEPS]: (committed[STEPS] ?? "") + line(stepLine("REQ-010/S-2", "red")),
  };
  const origin = await withOrigin(root);
  const target = await origin.advance({ ...remote, [BUILD_CHECKLIST]: CHECKLIST_TEXT, "docs/x.md": "# X\n" });
  const write = async (): Promise<void> => {
    for (const [path, content] of Object.entries(local)) await put(root, path, content);
  };
  await write();
  return {
    target,
    local,
    records: Object.fromEntries([GATES, STEPS].map((path) => [path, [...new Set([...linesOf(local[path] ?? ""), ...linesOf(remote[path] ?? "")])]])),
    async reset() {
      await rm(join(root, SYNC_FOLDER), { recursive: true, force: true });
      await git(["reset", "-q", "--hard", base], root);
      await git(["update-ref", "-d", "refs/remotes/origin/main"], root);
      await write();
    },
  };
}

/** `main` is at `origin/main`, each record is there once, the checklist too, and nothing is left of the sync. */
async function expectSynced(root: string, world: Behind, what: string): Promise<void> {
  expect(await git(["rev-parse", "main"], root), what).toBe(world.target);
  for (const [path, lines] of Object.entries(world.records)) expect(await notOnce(root, path, lines), `${what}: ${path}`).toEqual([]);
  expect(await text(root, BUILD_CHECKLIST), what).toBe(CHECKLIST_TEXT);
  expect(await exists(join(root, "docs/x.md")), what).toBe(true);
  expect(await exists(join(root, SYNC_FOLDER)), what).toBe(false);
}

describe("fx state sync that is killed", () => {
  it("REQ-074/S-6/AC-5 after each of its steps in turn, the next one loses no record, and fx story run is refused in between", { timeout: 400_000 }, async () => {
    await withStoryRepo(async ({ root }) => {
      const world = await behind(root);
      let [unfinished, done] = [0, false];
      for (let step = 1; !done; step += 1) {
        expect(step, "a sync ends before so many calls of git").toBeLessThan(100);
        const dir = join(root, "..", `git-${String(step)}`);
        const env = await scriptedGit(dir, { after: `[ "$n" -eq ${String(step)} ] && kill -9 $PPID` });
        const what = `killed after call ${String(step)} of git`;
        const killed = await fx(["state", "sync"], root, { ...env, ...tableEnv() });
        done = linesOf(await readFile(join(dir, "calls"), "utf8")).length < step;
        if (done) {
          expect(killed.code, output(killed)).toBe(0);
        } else if (await exists(join(root, SYNC_FOLDER))) {
          unfinished += 1;
          const refused = await fx(["story", "run", "REQ-010/S-1"], root, { ...NO_CLAUDE, ...tableEnv() });
          expect(refused.code, `${what}: ${output(refused)}`).toBe(1);
          expect(output(refused), what).toContain(UNFINISHED);
          expect(output(refused), what).toContain("fx state sync");
        }

        const next = await fx(["state", "sync"], root, tableEnv());
        expect(next.code, `${what}: ${output(next)}`).toBe(0);
        await expectSynced(root, world, what);
        await world.reset();
      }
      expect(unfinished, "the kills that left a sync unfinished").toBeGreaterThan(0);
    });
  });

  it("REQ-074/S-6/AC-5 fx schedule run puts the records back before it reads any, whatever the kill left of them", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      await git(["commit", "-q", "-am", "state: aged"], root);
      await toPr(root, "REQ-010");
      // This run remembers the lines of the uncommitted records (S-5).
      const first = await fx(["schedule", "run"], root, { ...NO_CLAUDE, ...tableEnv() });
      expect(first.code, output(first)).toBe(0);
      const seenFile = ".fx/scheduler/seen.json";
      const seen = await text(root, seenFile);
      const world = await behind(root);
      const env = await scriptedGit(join(root, "..", "kill-git"), { before: onCall(MERGE, "kill -9 $PPID; exit 1") });
      const half = async (path: string): Promise<void> => {
        const whole = world.local[path] ?? "";
        await put(root, path, whole.slice(0, Math.floor(whole.length / 2)));
      };
      const states: Readonly<Record<string, () => Promise<unknown>>> = {
        "as the kill left them": () => Promise.resolve(),
        "both missing": () => Promise.all([GATES, STEPS].map((path) => rm(join(root, path), { force: true }))),
        "one half written": () => half(STEPS),
        "one back and one half written": async () => {
          await put(root, GATES, world.local[GATES] ?? "");
          await half(STEPS);
        },
      };
      for (const [what, damage] of Object.entries(states)) {
        await fx(["state", "sync"], root, { ...env, ...tableEnv() });
        expect(await exists(join(root, SYNC_FOLDER)), `${what}: the killed sync left its folder`).toBe(true);
        await damage();

        const result = await fx(["--json", "schedule", "run"], root, { ...NO_CLAUDE, ...tableEnv() });

        expect(result.code, `${what}: ${output(result)}`).toBe(0);
        expect(JSON.parse(result.stdout), what).toMatchObject({ outcome: "idle", problems: [] });
        await expectSynced(root, world, what);
        await world.reset();
        await put(root, seenFile, seen);
      }

      // The scheduler already waits for the sync when it is killed, right after its merge; no earlier run remembers a line.
      await rm(join(root, seenFile));
      const [hold, held] = [join(root, "..", "hold"), join(root, "..", "held")];
      await writeFile(hold, "");
      const late = await scriptedGit(join(root, "..", "late-git"), {
        before: onCall(FETCH, `touch '${held}'; while [ -e '${hold}' ]; do sleep 0.1; done`),
        after: onCall(MERGE, "kill -9 $PPID"),
      });
      await withProcesses(async (processes) => {
        const sync = processes.start(["state", "sync"], root, late);
        await until("the held fetch", async () => ((await exists(held)) ? true : undefined));
        const scheduler = processes.start(["schedule", "run", "--max-starts", "1"], root, NO_CLAUDE);
        await until("the wait for the sync", () => Promise.resolve(scheduler.output().includes("waiting for pid") ? true : undefined));
        await rm(hold);
        expect((await endWithin(sync, performance.now(), 60_000)).signal, sync.output()).toBe("SIGKILL");
        const end = await endWithin(scheduler, performance.now(), 60_000);
        expect(scheduler.output()).not.toContain("started ");
        expect(end, scheduler.output()).toEqual({ code: 0, signal: null });
        await expectSynced(root, world, "killed while the scheduler waited");
      });
    });
  });

  it("REQ-074/S-6/AC-5 a record file with a torn last line does not stop the sync, and the torn text is set aside", async () => {
    await withStoryRepo(async ({ root }) => {
      const world = await behind(root);
      const torn = '{"at":"2026-12-19T10:00:00.000Z","note":"torn-te';
      await put(root, STEPS, (world.local[STEPS] ?? "") + torn);

      const result = await fx(["state", "sync"], root, tableEnv());

      expect(result.code, output(result)).toBe(0);
      await expectSynced(root, world, "torn");
      expect(await text(root, STEPS)).not.toContain("torn-te");
      const names = await readdir(join(root, ".fx/torn"));
      expect(names).toHaveLength(1);
      expect(await text(root, join(".fx/torn", names[0] ?? ""))).toBe(torn);
    });
  });
});

/** Shell lines that add a record to `steps.jsonl`, as a command that is not guarded does. */
async function adding(root: string, name: string): Promise<{ readonly line: string; readonly shell: string }> {
  const line = JSON.stringify(stepLine("REQ-010", "schedule_held", { reason: name }));
  const file = join(root, "..", name);
  await writeFile(file, `${line}\n`);
  return { line, shell: `cat '${file}' >> '${join(root, STEPS)}'` };
}

describe("fx state sync beside other commands", () => {
  it("REQ-074/S-6/AC-7 a record added when git is called for the merge, or for the checkout of gates.jsonl, is kept", async () => {
    await withStoryRepo(async ({ root }) => {
      const world = await behind(root);
      for (const [name, pattern] of [["merge", MERGE], ["checkout", CHECKOUT_GATES]] as const) {
        const added = await adding(root, `added-${name}`);
        const once = join(root, "..", `once-${name}`);
        const env = await scriptedGit(join(root, "..", `git-${name}`), { before: onCall(pattern, `[ -e '${once}' ] || { touch '${once}'; ${added.shell}; }`) });

        const result = await fx(["state", "sync"], root, { ...env, ...tableEnv() });

        expect(await exists(once), `${name}: git was called for it`).toBe(true);
        expect(result.code, `${name}: ${output(result)}`).toBe(0);
        await expectSynced(root, world, name);
        expect(await notOnce(root, STEPS, [added.line]), name).toEqual([]);
        await world.reset();
      }
    });
  });

  it("REQ-074/S-6/AC-7 a record added at each merge stops the sync after its second try, with every record back in its file", async () => {
    await withStoryRepo(async ({ root }) => {
      const world = await behind(root);
      const before = await git(["rev-parse", "HEAD"], root);
      const lines = [await adding(root, "added-1"), await adding(root, "added-2")];
      const tries = join(root, "..", "tries");
      const shell = `echo x >> '${tries}'; if [ "$(wc -l < '${tries}')" -eq 1 ]; then ${lines[0]?.shell ?? ""}; else ${lines[1]?.shell ?? ""}; fi`;
      const env = await scriptedGit(join(root, "..", "git-each"), { before: onCall(MERGE, shell) });

      const result = await fx(["state", "sync"], root, { ...env, ...tableEnv() });

      expect(result.code, output(result)).toBe(1);
      expect(linesOf(await readFile(tries, "utf8"))).toHaveLength(2);
      expect(await git(["rev-parse", "HEAD"], root)).toBe(before);
      expect(await notOnce(root, GATES, linesOf(world.local[GATES] ?? ""))).toEqual([]);
      expect(await notOnce(root, STEPS, [...linesOf(world.local[STEPS] ?? ""), ...lines.map((item) => item.line)])).toEqual([]);
      expect(await text(root, BUILD_CHECKLIST)).toBe(CHECKLIST_TEXT);
      expect(await exists(join(root, SYNC_FOLDER))).toBe(false);
    });
  });

  it("REQ-074/S-6/AC-7 while a sync runs, fx schedule run waits for its end and puts nothing back, and other commands are refused", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      await git(["commit", "-q", "-am", "state: aged"], root);
      await toPr(root, "REQ-010");
      const known = await fx(["schedule", "run"], root, { ...NO_CLAUDE, ...tableEnv() });
      expect(known.code, output(known)).toBe(0);
      const world = await behind(root);
      const [hold, held] = [join(root, "..", "hold"), join(root, "..", "held")];
      await writeFile(hold, "");
      // The end of the test removes `hold` with its folder: no loop is left behind.
      const env = await scriptedGit(join(root, "..", "held-git"), { before: onCall(MERGE, `touch '${held}'; while [ -e '${hold}' ]; do sleep 0.1; done`) });
      await withProcesses(async (processes) => {
        const sync = processes.start(["state", "sync"], root, env);
        await until("the held merge", async () => ((await exists(held)) ? true : undefined));
        const before = await stateFiles(root);

        const person = await fx(["story", "run", "REQ-010/S-1"], root, { ...NO_CLAUDE, ...tableEnv() });
        expect(person.code, output(person)).toBe(1);
        expect(output(person)).toContain(UNFINISHED);
        expect(output(person)).toMatch(/\bwait\b/i);
        const second = await fx(["state", "sync"], root, tableEnv());
        expect(second.code, output(second)).toBe(1);

        const scheduler = processes.start(["--json", "schedule", "run"], root, NO_CLAUDE);
        let ended = false;
        void scheduler.ended.then(() => {
          ended = true;
        });
        await pause(4000);
        expect(ended, scheduler.output()).toBe(false);
        expect(await exists(join(root, SYNC_FOLDER))).toBe(true);
        expect(await stateFiles(root)).toEqual(before);

        await rm(hold);
        expect(await endWithin(sync, performance.now(), 60_000), sync.output()).toEqual({ code: 0, signal: null });
        expect(await endWithin(scheduler, performance.now(), 60_000), scheduler.output()).toEqual({ code: 0, signal: null });
        expect(scheduler.output()).not.toContain("SCHEDULE_STATE_SHRUNK");
        expect(JSON.parse(scheduler.stdout())).toMatchObject({ outcome: "idle", problems: [] });
        await expectSynced(root, world, "after the held sync");
      });
    });
  });
});
