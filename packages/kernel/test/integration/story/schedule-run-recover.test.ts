import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { realChildAlive } from "../../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { childrenText, scheduleExit, type ScheduleResult } from "../../../src/story/schedule-stop.ts";
import { deadPid, leaseByHand } from "../../support/schedule-guard.ts";
import { type Clock, exists, LEASE, leaseText, makeSchedulerFolder, writeDated } from "../../support/schedule-lease.ts";
import {
  age,
  blockedOf,
  CHILDREN,
  childrenNow,
  fakePorts,
  type FakeOptions,
  GATES,
  iso,
  OUTPUT,
  requestOf,
  scheduleRecords,
  startClock,
  STEPS,
  toPr,
  withRunRepo,
} from "../../support/schedule-run.ts";
import { stepLine } from "../../support/schedule-state.ts";
import { endWithin, leftAfter, type RunningFx, until, withProcesses } from "../../support/signals.ts";
import { commitOnto, setBranch } from "../../support/state-branch.ts";
import {
  appendLine,
  fakeClaude,
  git,
  jsonLines,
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

/** A child that prints 90,000 characters in 3 seconds, a line every 100 milliseconds, then writes `file`; its exit code goes to `exit`, for its parent is dead. */
function talkingChild(file: string, exit: string): string {
  return [
    'import { writeFileSync } from "node:fs";',
    `process.on("exit", (code) => { writeFileSync(${JSON.stringify(exit)}, String(code)); });`,
    "let left = " + String(LINE_COUNT) + ";",
    "const timer = setInterval(() => {",
    `  process.stdout.write(${JSON.stringify(LINE)});`,
    "  left -= 1;",
    "  if (left > 0) return;",
    "  clearInterval(timer);",
    `  writeFileSync(${JSON.stringify(file)}, "");`,
    "}, 100);",
    "",
  ].join("\n");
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
  readonly problems: readonly { readonly code: string }[];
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
      await writeFile(script, talkingChild(file, exit));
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
