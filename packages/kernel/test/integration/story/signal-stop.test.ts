import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { REQUEST_TEXT, withPlannerRepo } from "../../support/planner-repo.ts";
import { BACKLOG, COMMANDS, PROJECT, scheduleRecords } from "../../support/schedule-run.ts";
import { alive, endWithin, heldGit, leftAfter, type Processes, until, withProcesses } from "../../support/signals.ts";
import { fakeClaude, fx, git, greenDone, jsonLines, PROJECT_FILES, stateFiles, STEPS, TARGET, withStoryRepo, type FakeClaude, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "refs/heads/fx/REQ-010/integration";
const PROFILE = ".factory/profiles/node-ts.yaml";
/** Where the held command writes its pids: a sandboxed command may write in the worktree. */
const HELD = ".vitest/held.json";

/** A bug of a component without screens, in the backlog: its first stage is the breakdown. */
const BUG_TEXT = REQUEST_TEXT.replace("type: feature", "type: bug");
const BUG_FILES = {
  [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("    path: packages/kernel\n", "    path: packages/kernel\n    has_screens: false\n"),
  [BACKLOG]: "format: 1\norder: [REQ-010]\n",
};

/** An engine that works for two minutes and has a child of its own. */
function longEngine(dir: string): Promise<FakeClaude> {
  return fakeClaude(dir, [{ stream: [], child: ["sleep", "120"], linger: 120_000 }]);
}

/** The pids of the engine that runs and of its child, once both are there. */
function enginePids(fake: FakeClaude): Promise<number[]> {
  return until("the engine and its child", async () => {
    const calls = await fake.calls();
    const engine = calls.find((call) => "prompt" in call)?.["pid"];
    const child = calls.find((call) => "childPid" in call)?.["childPid"];
    return typeof engine === "number" && typeof child === "number" ? [engine, child] : undefined;
  });
}

function commandFiles(root: string): Promise<string[]> {
  return readdir(join(root, COMMANDS)).catch(() => []);
}

/** A command that ignores SIGTERM and starts a process that ignores it too, in a group of its own. */
const IGNORES_TERM = `
import { spawn } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
process.on("SIGTERM", () => undefined);
setTimeout(() => process.exit(1), 120_000);
if (process.argv[2] !== "other") {
  const other = spawn(process.execPath, [process.argv[1], "other"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  other.stdout.once("data", () => {
    mkdirSync(".vitest", { recursive: true });
    writeFileSync("${HELD}.new", JSON.stringify([process.pid, other.pid]));
    renameSync("${HELD}.new", "${HELD}");
  });
} else console.log("ready");
`;

/** Starts `fx story land` on a green story whose first profile rule is that command; the command, and the pids once both run. */
async function landHeldByRule(repo: StoryRepo, processes: Processes): Promise<{ readonly fx: ReturnType<Processes["start"]>; readonly pids: number[] }> {
  const worktree = await greenDone(repo);
  const script = join(repo.root, "..", "ignores-term.mjs");
  await writeFile(script, IGNORES_TERM);
  const profile = await readFile(join(repo.root, PROFILE), "utf8");
  await writeFile(join(repo.root, PROFILE), profile.replace("rules:\n", `rules:\n  - { id: TST-999, check: "node ${script}" }\n`));
  const command = processes.start(["story", "land", TARGET], repo.root);
  const pids = await until("the sandboxed command", async () => {
    const text = await readFile(join(worktree, HELD), "utf8").catch(() => undefined);
    return text === undefined ? undefined : (JSON.parse(text) as number[]);
  });
  processes.add(...pids);
  return { fx: command, pids };
}

describe("REQ-074/S-2 a signal to a command that runs an engine", () => {
  it("REQ-074/S-2/AC-1 fx spec breakdown ends by SIGTERM, SIGINT and SIGHUP with its engine and the child of the engine, and records nothing", async () => {
    await withPlannerRepo(async ({ parent, root }) => {
      // As in a repository that a scheduler has used: the folder stays when the command file goes.
      await mkdir(join(root, COMMANDS), { recursive: true, mode: 0o700 });
      for (const name of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
        await withProcesses(async (processes) => {
          const fake = await longEngine(join(parent, `fake-${name}`));
          const command = processes.start(["spec", "breakdown", "REQ-010", "--no-gate"], root, fake.env);
          const pids = await enginePids(fake);
          processes.add(...pids);
          expect(await commandFiles(root), name).toEqual([`${String(command.pid)}.json`]);

          const sent = command.signal(name);
          const end = await endWithin(command, sent, 2000);

          expect(end, name).toMatchObject({ code: null, signal: name });
          expect(await leftAfter(pids, sent, 2000), `${name}: the engine and its child`).toEqual([]);
          expect(await commandFiles(root), name).toEqual([]);
          expect(await jsonLines(root, ".factory/state/runs.jsonl"), name).toEqual([]);
          expect(await jsonLines(root, STEPS), name).toEqual([]);
        });
      }
    });
  });

  it("REQ-074/S-2/AC-3 fx schedule stop ends the engine of a spec stage before the scheduler has ended", async () => {
    await withPlannerRepo(async ({ parent, root }) => {
      await withProcesses(async (processes) => {
        const fake = await longEngine(join(parent, "fake"));
        const scheduler = processes.start(["--json", "schedule", "run"], root, fake.env);
        const pids = await enginePids(fake);
        processes.add(...pids);
        expect(await commandFiles(root)).toHaveLength(1);

        const stop = await fx(["schedule", "stop"], root);
        expect(stop.code, stop.stdout + stop.stderr).toBe(0);
        await endWithin(scheduler, performance.now(), 20_000);

        expect(pids.filter(alive), "the engine and its child").toEqual([]);
        expect(await commandFiles(root)).toEqual([]);
        expect((JSON.parse(scheduler.stdout()) as { outcome: string }).outcome).toBe("stopped");
        const records = await scheduleRecords(root);
        expect(records.map((record) => [record["step"], record["target"], record["reason"]])).toEqual([
          ["scheduled", "REQ-010", undefined],
          ["schedule_ended", "REQ-010", "stopped"],
        ]);
      });
    }, BUG_TEXT, BUG_FILES);
  });
});

describe("REQ-074/S-2 a signal to a story step", () => {
  it("REQ-074/S-2/AC-2 a sandboxed command that ignores SIGTERM and its process in another group are killed after the wait", async () => {
    await withStoryRepo(async (repo) => {
      await withProcesses(async (processes) => {
        const { fx: command, pids } = await landHeldByRule(repo, processes);
        const sent = command.signal("SIGTERM");
        await sleep(4000);
        expect(alive(command.pid), "fx waits 5 seconds before SIGKILL").toBe(true);

        const end = await endWithin(command, sent, 8000);
        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(pids, sent, 8000), "the command and its process").toEqual([]);
      });
    });
  });

  it("REQ-074/S-2/AC-2 a second SIGTERM half a second later kills them at once", async () => {
    await withStoryRepo(async (repo) => {
      await withProcesses(async (processes) => {
        const { fx: command, pids } = await landHeldByRule(repo, processes);
        const sent = command.signal("SIGTERM");
        await sleep(500);
        command.signal("SIGTERM");

        const end = await endWithin(command, sent, 2000);
        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(pids, sent, 2000), "the command and its process").toEqual([]);
      });
    });
  });

  it("REQ-074/S-2/AC-6 a landing stopped during its merge records nothing, moves no branch, and lands when it is run again", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const tip = await git(["rev-parse", INTEGRATION], repo.root);
      await withProcesses(async (processes) => {
        const held = await heldGit(join(repo.root, "..", "held-git"), "merge-tree");
        const command = processes.start(["story", "land", TARGET], repo.root, held.env);
        const pids = await until("the held git merge-tree", held.pids);
        processes.add(...pids);
        const before = await stateFiles(repo.root);

        const sent = command.signal("SIGTERM");
        const end = await endWithin(command, sent, 8000);

        expect(end).toMatchObject({ code: null, signal: "SIGTERM" });
        expect(await leftAfter(pids, sent, 8000), "the held git and its sleep").toEqual([]);
        expect(await stateFiles(repo.root)).toEqual(before);
        expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(tip);
      });

      const again = await fx(["story", "land", TARGET], repo.root);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET });
      expect(await git(["rev-parse", INTEGRATION], repo.root)).not.toBe(tip);
    });
  });
});
