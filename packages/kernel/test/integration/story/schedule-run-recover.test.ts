import { mkdir, readdir, readFile, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { realChildAlive } from "../../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { childrenText, scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { deadPid, leaseByHand, output, TOKEN_ENV } from "../../support/schedule-guard.ts";
import { type Clock, exists, LEASE, leaseText, makeSchedulerFolder, writeDated } from "../../support/schedule-lease.ts";
import {
  age,
  blockedOf,
  CHILDREN,
  childrenNow,
  COMMANDS,
  fakePorts,
  type FakeOptions,
  GATES,
  iso,
  leaseToken,
  OUTPUT,
  requestOf,
  scheduleRecords,
  startClock,
  STEPS,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { stepLine } from "../../support/schedule-state.ts";
import { alive as pidAlive, endWithin, leftAfter, processTable, type RunningFx, tableEnv, until, withProcesses } from "../../support/signals.ts";
import { commitOnto, setBranch } from "../../support/state-branch.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  jsonLines,
  MAIN,
  MATH_FILE,
  MATH_GOOD,
  RED_TEST,
  RED_TEST_FILE,
  type StoryRepo,
  withoutTestChecks,
  withStoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const DEAD_TOKEN = "fedcba9876543210fedcba9876543210";
const DEAD_PID = 999_999;
const CHILD_PID = 4242;
const BUILD_010 = ["request", "run", "REQ-010"];

/**
 * REQ-010 and REQ-011 ready for `build`; the lease of a scheduler that died (its pid dead for the hooks), its `children.json`
 * holding REQ-010's child (or none) and a `scheduled` record of REQ-010 with no `schedule_ended`.
 */
async function withDeadScheduler(withChild: boolean, fn: (repo: StoryRepo, clock: Clock) => Promise<void>): Promise<void> {
  await withRunRepo(
    async (repo) => {
      const clock = startClock();
      const old = clock.now - 600_000;
      await makeSchedulerFolder(repo.root);
      await writeDated(repo.root, LEASE, leaseText({ token: DEAD_TOKEN, pid: DEAD_PID, host: "h1", startedAt: iso(old) }), old);
      const children = withChild ? [{ request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: CHILD_PID, startedAt: iso(old) }] : [];
      await writeDated(repo.root, CHILDREN, childrenText(DEAD_TOKEN, children), old);
      await appendLine(repo.root, STEPS, { at: iso(old), level: "L0", target: "REQ-010", step: "scheduled", stage: "build", command: BUILD_010 });
      await fn(repo, clock);
    },
    { others: ["REQ-011"], ceiling: 2 },
  );
}

function ports(root: string, clock: Clock, childAlive: (pid: number) => boolean): ReturnType<typeof fakePorts> {
  const options: FakeOptions = {
    clock,
    childAlive,
    hooks: { isAlive: (pid) => pid !== DEAD_PID },
    onSpawn: (child) => {
      child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
    },
  };
  return fakePorts(root, options);
}

/** REQ-010's end, recorded by the restart: `exit` null, `lost`, which blocks nothing; REQ-010 started again, once, beside REQ-011. */
async function expectRecovered(root: string, h: ReturnType<typeof fakePorts>, result: ScheduleResult): Promise<void> {
  const ends = (await scheduleRecords(root)).filter((record) => record["step"] === "schedule_ended" && record["target"] === "REQ-010");
  expect(ends.map((record) => [record["stage"], record["command"], record["exit"], record["reason"], record["codes"]])).toEqual([
    ["build", BUILD_010, null, "lost", undefined],
    ["build", BUILD_010, 0, "done", undefined],
  ]);
  expect(h.lines).toContain("ended REQ-010 build: lost");
  expect(await blockedOf(root, "REQ-010", h.clock)).toBeUndefined();
  expect(h.spawns.map((call) => requestOf(call.argv)).sort()).toEqual(["REQ-010", "REQ-011"]);
  expect(h.kills).toEqual([]);
  expect(scheduleExit(result)).toBe(0);
}

describe("runSchedule: the children of a scheduler that died", () => {
  it("REQ-033/S-9/AC-6 a recorded child still alive refuses the run and releases the lease", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      const h = ports(root, clock, (pid) => pid === CHILD_PID);
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      expect(h.spawns).toEqual([]);
      expect(result.problems.map((item) => item.code)).toEqual(["SCHEDULE_CHILD_RUNNING"]);
      expect(result.problems[0]?.message).toContain("REQ-010 build");
      expect(result.problems[0]?.message).toContain(String(CHILD_PID));
      expect(result.outcome).toBe("refused");
      expect(scheduleExit(result)).toBe(1);
      expect(await exists(join(root, LEASE))).toBe(false);
      expect(h.kills).toEqual([]);
    });
  });

  it("REQ-033/S-9/AC-6 with --wait the run waits for the recorded child, then records its end and goes on", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      let answers = 0;
      const h = ports(root, clock, (pid) => {
        if (pid !== CHILD_PID) return false;
        answers += 1;
        return answers <= 2;
      });
      const result: ScheduleResult = await runSchedule(root, h.options({ wait: true }), h.ports, h.print);

      const first = h.spawns[0]?.at ?? 0;
      const before = h.sleeps.filter((item) => item.at < first);
      expect(before.length).toBeGreaterThanOrEqual(2);
      for (const item of h.sleeps) expect(item.ms).toBeLessThanOrEqual(1000);
      await expectRecovered(root, h, result);
      expect(result.problems).toEqual([]);
    });
  });

  it("REQ-033/S-9/AC-6 a recorded child that is gone gets its end, leaves children.json, and the run goes on", async () => {
    await withDeadScheduler(true, async ({ root }, clock) => {
      const h = ports(root, clock, () => false);
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      await expectRecovered(root, h, result);
      const atSpawn = (h.spawns[0]?.childrenAtSpawn?.children ?? []).map((entry) => entry["pid"]);
      expect(atSpawn).not.toContain(CHILD_PID);
      expect((childrenNow(root)?.children ?? []).map((entry) => entry["pid"])).not.toContain(CHILD_PID);
      const seen = result.ended.filter((unit) => unit.exit !== null).map((unit) => [unit.request, unit.reason]);
      expect(seen.sort()).toEqual([
        ["REQ-010", "done"],
        ["REQ-011", "done"],
      ]);
    });
  });

  it("REQ-033/S-9/AC-6 a scheduled record with no child in the file gets its end and nothing is signalled", async () => {
    await withDeadScheduler(false, async ({ root }, clock) => {
      const h = ports(root, clock, () => false);
      const result: ScheduleResult = await runSchedule(root, h.options(), h.ports, h.print);

      await expectRecovered(root, h, result);
    });
  });

  it("REQ-033/S-9/AC-6 realChildAlive reads ps through its runner and fails closed", () => {
    const script = "/work/factory/packages/kernel/src/cli/main.ts";
    const pid = process.pid;
    const alive = (text: string): boolean => realChildAlive(script, () => ({ ok: true, text }))(pid);

    expect(realChildAlive(script, () => ({ ok: false }))(pid)).toBe(true);
    expect(alive("")).toBe(false);
    expect(alive(`${String(pid)} /usr/bin/node ${script} request run REQ-010\n`)).toBe(true);
    expect(alive(`    1 /usr/bin/node ${script} request run REQ-010\n`)).toBe(false);
    expect(alive(`${String(pid)} /usr/bin/node /elsewhere/other.js\n`)).toBe(false);
  });
});

const SCHEDULER = fileURLToPath(new URL("../../support/scheduler-process.ts", import.meta.url));
const LINE = `${"x".repeat(2_999)}\n`;
const LINE_COUNT = 30;

const TALKING_CHILD = `import { readFileSync, writeFileSync } from "node:fs";
const { exit, file, line, count } = JSON.parse(readFileSync(new URL(import.meta.url + ".json"), "utf8"));
process.on("exit", (code) => { writeFileSync(exit, String(code)); });
let left = count;
const timer = setInterval(() => {
  process.stdout.write(line);
  left -= 1;
  if (left > 0) return;
  clearInterval(timer);
  writeFileSync(file, "");
}, 100);
`;

/** A child that prints 90,000 characters in 3 seconds, a line every 100 milliseconds, then writes `file`; its exit code goes to `exit`, for its parent is dead. */
async function talkingChild(script: string, file: string, exit: string): Promise<void> {
  await writeFile(`${script}.json`, JSON.stringify({ exit, file, line: LINE, count: LINE_COUNT }));
  await writeFile(script, TALKING_CHILD);
}

function childPid(root: string): Promise<number> {
  return until("the child of the scheduler", () => {
    const pid = childrenNow(root)?.children[0]?.["pid"];
    return Promise.resolve(typeof pid === "number" && pid !== CHILD_PID ? pid : undefined);
  });
}

async function killScheduler(scheduler: RunningFx): Promise<void> {
  scheduler.signal("SIGKILL");
  expect(await scheduler.ended).toEqual({ code: null, signal: "SIGKILL" });
}

/** The `schedule_ended` records of REQ-010, in order. */
async function endsOf010(root: string): Promise<unknown[]> {
  const records = await scheduleRecords(root);
  return records.filter((record) => record["step"] === "schedule_ended").map((record) => [record["target"], record["stage"], record["exit"], record["reason"], record["codes"]]);
}

interface RunDocument {
  readonly outcome: string;
  readonly started: readonly unknown[];
  readonly problems: readonly { readonly code: string; readonly message: string }[];
  readonly plan: { readonly entries: readonly { readonly request: string; readonly decision: string; readonly reasons: readonly unknown[] }[] } | null;
}

function documentOf(run: RunningFx): RunDocument {
  return JSON.parse(run.stdout()) as RunDocument;
}

describe("a scheduler that receives SIGKILL", () => {
  it("REQ-074/S-3/AC-1 its child goes on writing, ends with exit 0 and leaves its file", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const [script, file, exit] = ["child.mjs", "done", "exit"].map((name) => join(root, "..", name)) as [string, string, string];
      await talkingChild(script, file, exit);
      await withProcesses(async (processes) => {
        const scheduler = processes.start([script], root, {}, SCHEDULER);
        const child = await childPid(root);
        processes.add(child);
        await killScheduler(scheduler);
        expect(await exists(file), "the child still ran when its scheduler died").toBe(false);

        const code = await until("the exit of the child", async () => {
          const text = await readFile(exit, "utf8").catch(() => "");
          return text === "" ? undefined : text;
        });
        expect({ code, file: await exists(file) }).toEqual({ code: "0", file: true });
        const names = (await readdir(join(root, OUTPUT))).filter((name) => name.startsWith(`${String(scheduler.pid)}-`) && name.endsWith(".out"));
        expect(names).toHaveLength(1);
        expect(await readFile(join(root, OUTPUT, names[0] ?? ""), "utf8")).toBe(LINE.repeat(LINE_COUNT));
      });
    });
  });

  it("REQ-074/S-3/AC-2 the end that nobody saw is lost and the request starts again, once: a second one in a row blocks it", async () => {
    await withStoryRepo(async ({ root }) => {
      await age(root, GATES);
      const dead = await deadPid();
      const old = Date.now() - 600_000;
      await leaseByHand(root, dead, DEAD_TOKEN);
      const entry = { request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: dead, startedAt: iso(old) };
      await writeDated(root, CHILDREN, childrenText(DEAD_TOKEN, [entry]), old);
      await mkdir(join(root, OUTPUT), { mode: 0o700 });
      const oldFiles = [`${String(dead)}-1.err`, `${String(dead)}-1.out`];
      for (const name of oldFiles) await writeFile(join(root, OUTPUT, name), "old", { mode: 0o600 });
      await appendLine(root, STEPS, { at: iso(old), level: "L0", target: "REQ-010", step: "scheduled", stage: "build", command: BUILD_010 });

      await withProcesses(async (processes) => {
        const fake = await fakeClaude(join(root, "..", "fake"), [{ stream: [], linger: 120_000 }]);
        const first = processes.start(["schedule", "run"], root, fake.env);
        await until("the end that nobody saw", async () => ((await endsOf010(root)).length > 0 ? true : undefined));
        expect(await endsOf010(root)).toEqual([["REQ-010", "build", null, "lost", undefined]]);
        const engine = await until("the engine of the child", async () => {
          const pid = (await fake.calls()).find((call) => "prompt" in call)?.["pid"];
          return typeof pid === "number" ? pid : undefined;
        });
        const child = Number(childrenNow(root)?.children[0]?.["pid"]);
        processes.add(engine, child);

        expect(first.stdout().split("\n").filter((line) => /^(?:started|ended) /.test(line))).toEqual(["ended REQ-010 build: lost", "started REQ-010 build: fx request run REQ-010"]);
        const files = await readdir(join(root, OUTPUT));
        expect(files.filter((name) => oldFiles.includes(name))).toEqual([]);
        expect(files.filter((name) => name.startsWith(`${String(first.pid)}-`))).toHaveLength(2);

        await killScheduler(first);
        for (const pid of [child, engine]) process.kill(pid, "SIGKILL");
        expect(await leftAfter([child, engine], performance.now(), 5000)).toEqual([]);
        const second = processes.start(["--json", "schedule", "run"], root, fake.env);
        const end = await endWithin(second, performance.now(), 60_000);

        expect(await endsOf010(root), second.output()).toEqual([
          ["REQ-010", "build", null, "lost", undefined],
          ["REQ-010", "build", null, "lost", undefined],
        ]);
        expect(end).toEqual({ code: 1, signal: null });
        expect(second.output()).toContain("ended REQ-010 build: blocked: lost");
        const document = documentOf(second);
        expect(document.started).toEqual([]);
        expect(document.plan?.entries).toMatchObject([{ request: "REQ-010", decision: "wait", reasons: [{ code: "blocked", detail: "build lost" }] }]);
        expect(await readdir(join(root, OUTPUT))).toEqual([]);
      });
    });
  });
});

const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const BUILT = {
  [MATH_FILE]: MATH_GOOD,
  [RED_TEST_FILE]: RED_TEST,
  "packages/kernel/src/square.ts": "export function square(n: number): number { return n * n; }\n",
  "packages/kernel/test/unit/square.test.ts": SQUARE_TEST,
};
const PROFILE = ".factory/profiles/node-ts.yaml";

/** REQ-010 built, so ready for `acceptance`; its request check passes, but waits a minute at most for the file `go` beside the checkout. */
async function withHeldCheck(fn: (root: string, go: string) => Promise<void>): Promise<void> {
  await withStoryRepo(async ({ root }) => {
    const go = join(root, "..", "go");
    const hold = `for i in $(seq 600); do [ -e '${go}' ] && exit 0; sleep 0.1; done; exit 1`;
    const profile = withoutTestChecks(await readFile(join(repoRoot, PROFILE), "utf8")).replace(
      /^request_checks:\n(?:[ \t].*\n)*/m,
      `request_checks:\n  - { id: HOLD, check: ${JSON.stringify(hold)} }\n`,
    );
    expect(profile).toContain("id: HOLD");
    await writeFile(join(root, PROFILE), profile);
    await git(["commit", "-q", "-a", "-m", "profile"], root);
    const main = await git(["rev-parse", "refs/heads/main"], root);
    await setBranch(root, "fx/REQ-010/integration", await commitOnto(root, main, BUILT, "land(REQ-010)"));
    for (const story of ["S-1", "S-2"]) await appendLine(root, STEPS, stepLine(`REQ-010/${story}`, "landed"));
    for (const path of [GATES, STEPS]) await age(root, path);
    await fn(root, go);
  });
}

describe("a child that passes after its scheduler died", () => {
  it("REQ-074/S-3/AC-7 the acceptance that it finished is recorded lost with STAGE_PASSED, and neither run again nor blocked", async () => {
    await withHeldCheck(async (root, go) => {
      await withProcesses(async (processes) => {
        const scheduler = processes.start(["schedule", "run"], root);
        const child = await childPid(root);
        processes.add(child);
        await until("the worktree of the request check", async () => ((await exists(join(root, "..", "demo.worktrees", "REQ-010"))) ? true : undefined));
        await killScheduler(scheduler);
        const before = await jsonLines(root, STEPS);
        expect(before.at(-1)).toMatchObject({ step: "scheduled", target: "REQ-010", stage: "acceptance" });

        const early = processes.start(["--json", "schedule", "run"], root);
        expect(await endWithin(early, performance.now(), 60_000), early.output()).toEqual({ code: 1, signal: null });
        expect(documentOf(early).problems.map((item) => item.code)).toEqual(["SCHEDULE_CHILD_RUNNING"]);
        expect(await jsonLines(root, STEPS)).toEqual(before);

        await writeFile(go, "");
        expect(await leftAfter([child], performance.now(), 90_000), "the child").toEqual([]);
        const late = processes.start(["--json", "schedule", "run"], root);
        const end = await endWithin(late, performance.now(), 60_000);

        expect(await endsOf010(root), late.output()).toEqual([["REQ-010", "acceptance", null, "lost", ["STAGE_PASSED"]]]);
        expect(end).toEqual({ code: 0, signal: null });
        expect(late.output()).toContain("ended REQ-010 acceptance: lost");
        const document = documentOf(late);
        expect(document.started).toEqual([]);
        expect(document.plan?.entries).toMatchObject([{ request: "REQ-010", decision: "wait", reasons: [{ code: "needs-open-pr" }] }]);
        const checked = (await jsonLines(root, STEPS)).filter((record) => record["step"] === "request_checked");
        expect(checked.map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "pass"]]);
      });
    });
  });
});

const OLD_START = "Mon Jan  1 00:00:00 2024";

/** A program that does nothing until it is killed. */
async function idleScript(root: string): Promise<string> {
  const script = join(root, "..", "idle.mjs");
  await writeFile(script, "setInterval(() => undefined, 1000);\n");
  return script;
}

async function leaseNow(root: string): Promise<{ text: string; ino: number; mtimeMs: number }> {
  const { ino, mtimeMs } = await stat(join(root, LEASE));
  return { text: await readFile(join(root, LEASE), "utf8"), ino, mtimeMs };
}

async function dateLease(root: string, ms: number): Promise<void> {
  await utimes(join(root, LEASE), ms / 1000, ms / 1000);
}

/** The lease once the process `pid` holds it: well before the two minutes that a silent holder is given. */
function leaseOf(root: string, pid: number): Promise<Record<string, unknown>> {
  return until("the lease of the new scheduler", async () => {
    const text = await readFile(join(root, LEASE), "utf8").catch(() => "");
    if (!text.trimEnd().endsWith("}")) return undefined;
    const lease = JSON.parse(text) as Record<string, unknown>;
    return lease["pid"] === pid ? lease : undefined;
  });
}

/** What a dead scheduler left: its lease, the file of a person's command and the entry of REQ-010's child, both of `pid`, and its `scheduled` record. */
async function leftFiles(root: string, pid: number, extra: Readonly<Record<string, unknown>> = {}): Promise<void> {
  const old = Date.now() - 600_000;
  await leaseByHand(root, await deadPid(), DEAD_TOKEN);
  await mkdir(join(root, COMMANDS), { mode: 0o700 });
  const command = { pid, startedAt: iso(old), command: "request run REQ-010", scheduled: false, ...extra };
  await writeFile(join(root, COMMANDS, `${String(pid)}.json`), JSON.stringify(command), { mode: 0o600 });
  const child = { request: "REQ-010", stage: "build", argv: BUILD_010, pid, startedAt: iso(old), ...extra };
  await writeFile(join(root, CHILDREN), JSON.stringify({ format: 1, token: DEAD_TOKEN, children: [child] }), { mode: 0o600 });
  await appendLine(root, STEPS, { at: iso(old), level: "L0", target: "REQ-010", step: "scheduled", stage: "build", command: BUILD_010 });
}

describe("the holder of a lease is a pid and its start time", () => {
  it("REQ-074/S-4/AC-2 a scheduler that slept ten minutes keeps its lease; once it is killed the next one takes it at once", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const script = await idleScript(root);
      await withProcesses(async (processes) => {
        const first = processes.start([script], root, {}, SCHEDULER);
        const child = await childPid(root);
        processes.add(child);
        // Stopped, it renews nothing, as while the machine sleeps.
        first.signal("SIGSTOP");
        await dateLease(root, Date.now() - 600_000);
        const before = await leaseNow(root);

        const second = processes.start(["--json", "schedule", "run"], root);
        expect(await endWithin(second, performance.now(), 60_000), second.output()).toEqual({ code: 1, signal: null });
        const { problems } = documentOf(second);
        expect(problems.map((item) => item.code)).toEqual(["SCHEDULE_LOCK_HELD"]);
        expect(problems[0]?.message).toContain(String(first.pid));
        expect(await leaseNow(root)).toEqual(before);

        await dateLease(root, Date.now());
        await killScheduler(first);
        process.kill(child, "SIGKILL");
        expect(await leftAfter([child], performance.now(), 5000)).toEqual([]);
        const third = processes.start([script], root, {}, SCHEDULER);
        expect((await leaseOf(root, third.pid))["token"]).not.toBe((JSON.parse(before.text) as { token: string }).token);
      });
    });
  });

  it("REQ-074/S-4/AC-4 a command file and a child whose pid now belongs to another process hold nothing back", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const script = join(root, "..", "child.mjs");
      await writeFile(script, "");
      await withProcesses(async (processes) => {
        // It names the script of the children and leads its group: only its start time tells it from the child.
        const other = processes.start([script], root, {}, await idleScript(root));
        await leftFiles(root, other.pid, { start: OLD_START });

        const run = processes.start([script], root, {}, SCHEDULER);
        await endWithin(run, performance.now(), 60_000);

        expect(run.output()).not.toContain("waiting for pid");
        expect(run.output()).not.toContain("SCHEDULE_CHILD_RUNNING");
        expect(await exists(join(root, COMMANDS, `${String(other.pid)}.json`))).toBe(false);
        expect((await endsOf010(root))[0]).toEqual(["REQ-010", "build", null, "lost", undefined]);
        expect(run.output()).toContain("started REQ-010 build");
        expect(pidAlive(other.pid)).toBe(true);
      });
    });
  });

  it("REQ-074/S-4/AC-6 the files of an older fx are judged as today, and the new lease and child entry hold their start time", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      const script = await idleScript(root);
      const dead = await deadPid();
      await leftFiles(root, dead);
      await withProcesses(async (processes) => {
        const run = processes.start([script], root, {}, SCHEDULER);
        const lease = await leaseOf(root, run.pid);
        const child = await until("the child of the new scheduler", () => {
          const pid = childrenNow(root)?.children[0]?.["pid"];
          return Promise.resolve(typeof pid === "number" && pid !== dead ? pid : undefined);
        });
        processes.add(child);
        const starts = new Map((await processTable()).map((row) => [row.pid, row.start]));

        expect(run.output()).not.toContain("SCHEDULE_LOCK_UNSAFE");
        expect(await exists(join(root, COMMANDS, `${String(dead)}.json`))).toBe(false);
        expect(await endsOf010(root)).toEqual([["REQ-010", "build", null, "lost", undefined]]);
        expect(starts.get(run.pid)).toBeDefined();
        expect(lease["start"]).toBe(starts.get(run.pid));
        // The entry is written at once, then again with the start time.
        const start = await until("the start time of the child", () => Promise.resolve(childrenNow(root)?.children[0]?.["start"]));
        expect(start).toBe(starts.get(child));
      });
    });
  });
});

const RUNNING = "SCHEDULER_RUNNING";

describe("a command beside the child of a dead scheduler", () => {
  it("REQ-074/S-4/AC-5 a person's command is refused while the child lives, fx status is not, and it starts once the child ended", async () => {
    await withRunRepo(
      async ({ root }) => {
        await age(root, GATES);
        await withProcesses(async (processes) => {
          const linger = [{ stream: [], linger: 120_000 }];
          const fake = await fakeClaude(join(root, "..", "fake"), linger);
          const person = await fakeClaude(join(root, "..", "fake-person"), linger);
          const engineOf = (claude: typeof fake): Promise<number> =>
            until("an engine", async () => {
              const pid = (await claude.calls()).find((call) => "prompt" in call)?.["pid"];
              return typeof pid === "number" ? pid : undefined;
            });
          const scheduler = processes.start(["schedule", "run"], root, fake.env);
          const engine = await engineOf(fake);
          const child = await childPid(root);
          processes.add(engine, child);
          await killScheduler(scheduler);
          expect(pidAlive(child), "the child outlives its scheduler").toBe(true);

          const storyRun = ["story", "run", "REQ-011/S-1"];
          const refused = processes.start(storyRun, root, person.env);
          let end: unknown;
          void refused.ended.then((value) => {
            end = value;
          });
          // Without the refusal the command goes on to its first agent.
          await until("the refusal or an agent", async () => (end !== undefined || (await person.prompts()).length > 0 ? true : undefined));
          expect(end, refused.output()).toEqual({ code: 1, signal: null });
          const line = refused.output().split("\n").find((text) => text.includes(RUNNING));
          expect(line, refused.output()).toBeDefined();
          expect(line).toContain("REQ-010");
          expect(line).toContain(String(child));
          expect(await person.prompts()).toEqual([]);
          const status = processes.start(["status"], root);
          await endWithin(status, performance.now(), 60_000);
          expect(status.output()).not.toContain(RUNNING);

          for (const pid of [child, engine]) process.kill(pid, "SIGKILL");
          expect(await leftAfter([child, engine], performance.now(), 5000)).toEqual([]);
          const started = processes.start(storyRun, root, person.env);
          processes.add(await engineOf(person));
          expect(started.output()).not.toContain(RUNNING);
        });
      },
      { others: ["REQ-011"], ceiling: 1 },
    );
  });

  it("REQ-074/S-4/AC-5 the child proves itself with the token of its dead scheduler; another token is refused", async () => {
    await withRunRepo(async ({ root }) => {
      await withProcesses(async (processes) => {
        // An `fx` in a group of its own, as the scheduler starts it.
        const child = processes.start([MAIN], root, {}, await idleScript(root));
        await leaseByHand(root, await deadPid(), DEAD_TOKEN);
        const entry = { request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: child.pid, startedAt: iso(Date.now()) };
        await writeDated(root, CHILDREN, childrenText(DEAD_TOKEN, [entry]), Date.now());
        const gate = ["gate", "specs", "REQ-010/S-1"];

        const other = await fx(gate, root, { ...tableEnv(), [TOKEN_ENV]: "0".repeat(32) });
        expect(other.code, output(other)).toBe(1);
        expect(output(other)).toContain(RUNNING);
        const own = await fx(gate, root, { ...tableEnv(), [TOKEN_ENV]: leaseToken(root) });
        expect(own.code, output(own)).toBe(0);
        expect(output(own)).not.toContain(RUNNING);
      });
    });
  });

  it("REQ-074/S-4/AC-5 a living child also counts for an fx reached by another path", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      // As `node_modules/@factory/kernel` is a link to `packages/kernel`.
      const kernel = join(root, "..", "kernel-link");
      await symlink(join(repoRoot, "packages/kernel"), kernel);
      const [direct, linked] = [join(repoRoot, "packages/kernel/bin/fx.js"), join(kernel, "bin/fx.js")];
      await withProcesses(async (processes) => {
        const fake = await fakeClaude(join(root, "..", "fake"), [{ stream: [], linger: 120_000 }]);
        const scheduler = processes.start(["schedule", "run"], root, fake.env, direct);
        const engine = await until("an engine", async () => {
          const pid = (await fake.calls()).find((call) => "prompt" in call)?.["pid"];
          return typeof pid === "number" ? pid : undefined;
        });
        const child = await childPid(root);
        processes.add(engine, child);
        await until("the start time of the child", () => Promise.resolve(childrenNow(root)?.children[0]?.["start"]));
        await killScheduler(scheduler);

        const person = processes.start(["gate", "specs", "REQ-010/S-1"], root, {}, linked);
        await endWithin(person, performance.now(), 60_000);
        // A run that does not see the child starts another one, whose agent ends at once.
        const brief = await fakeClaude(join(root, "..", "fake-next"), []);
        const next = processes.start(["schedule", "run"], root, brief.env, linked);
        await endWithin(next, performance.now(), 60_000);

        expect(pidAlive(child), "the child still lives").toBe(true);
        expect.soft(person.output(), "a person's command").toContain(RUNNING);
        expect.soft(next.output(), "the next scheduler").toContain("SCHEDULE_CHILD_RUNNING");
      });
    });
  });
});
