import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runSandboxed } from "../../../src/loop/sandboxed.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import type { MachineFacts } from "../../../src/story/schedule-plan.ts";
import { preflightRepo, removePreflightRepos } from "../../support/preflight-repo.ts";
import { BACKLOG, fakePorts, type Harness, iso, PROJECT, requestOf, STEPS, toPr, withRunRepo } from "../../support/schedule-run.ts";
import { put, stepLine } from "../../support/schedule-state.ts";
import { appendLine, fakeClaude, fx, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

/** REQ-086/S-2: a run that the machine holds, and the number of test workers that the kernel gives. */

const WORKERS = "VITEST_MAX_WORKERS";
/** A third of the cores, rounded down, and 1 at least. */
const SHARE = String(Math.max(1, Math.floor(availableParallelism() / 3)));

interface Seen {
  /** When each child started, in ms after the start of the run. */
  readonly starts: readonly { readonly request: string; readonly at: number }[];
  /** Whether the first child still ran when the second one started. */
  readonly sideBySide: boolean;
}

/**
 * A run with a ceiling of 2 on two requests ready for `build`. The machine has a load of 30 on 12 cores for the first
 * `loadedMs`, then it is idle. The first child ends once the second one started, or after 5 minutes.
 */
async function runOnMachine(loadedMs: number): Promise<Seen> {
  let seen: Seen | undefined;
  await withRunRepo(
    async ({ root }) => {
      let sideBySide = false;
      const h: Harness = fakePorts(root, {
        onSpawn: (_child, { children }) => {
          if (children.length === 2) sideBySide = children[0]?.ended === false;
        },
        onSleep: ({ children, clock }) => {
          const [first] = children;
          if (first === undefined || (children.length < 2 && clock.now < first.call.at + 300_000)) return;
          for (const child of children) child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
        },
      });
      const start = h.clock.now;
      const machine = () => Promise.resolve({ load: h.clock.now < start + loadedMs ? 30 : 0.5, cores: 12, memoryShort: false });
      await runSchedule(root, h.options(), { ...h.ports, machine }, h.print);
      seen = { starts: h.spawns.map((call) => ({ request: requestOf(call.argv), at: call.at - start })), sideBySide };
    },
    { others: ["REQ-011"], ceiling: 2 },
  );
  if (seen === undefined) throw new Error("the run did not end");
  return seen;
}

interface DeferredCase {
  /** When REQ-011 ends, in ms after its start, and the requests that its end brings to their `pr` stage. */
  readonly endsAt: number;
  readonly built?: readonly string[];
  readonly maxStarts?: number;
  /** Without them, the machine holds nothing. */
  readonly facts?: MachineFacts;
  /** When the backlog becomes wrong: the next read of the world halts the run. */
  readonly wrongAt?: number;
  /** From the plan that follows the end of REQ-011, the clock moves 2 s each time the run looks at it, for 8 s. */
  readonly slowPlan?: boolean;
}

interface Deferred {
  readonly outcome: string;
  /** The lines that say a start is deferred. */
  readonly deferred: readonly string[];
  /** When each child started and when the run made the plan it started from, and when the run ended, in ms after the start of the run. */
  readonly starts: readonly { readonly request: string; readonly at: number; readonly plannedAt: number | undefined }[];
  readonly end: number;
  /** When the run planned while REQ-011 ran. */
  readonly plans: readonly number[];
  /** The waits of less than a second: a run that turns without rest has many. */
  readonly shortWaits: number;
}

const LOADED: MachineFacts = { load: 30, cores: 12, memoryShort: true };

/**
 * A run on two requests ready for `build`. Another command wrote a record of REQ-010, the better ranked one, a second
 * ago: the run defers it for 59 s and starts REQ-011. It reads the world again every 30 s.
 */
async function runDeferred({ endsAt, built = ["REQ-011"], maxStarts = 20, facts, wrongAt = Infinity, slowPlan = false }: DeferredCase): Promise<Deferred> {
  let seen: Deferred | undefined;
  await withRunRepo(
    async ({ root }) => {
      const plans: number[] = [];
      const startPlans: (number | undefined)[] = [];
      const h: Harness = fakePorts(root, {
        onSpawn: (child) => {
          startPlans.push(plans.at(-1));
          if (requestOf(child.call.argv) === "REQ-010") child.end({ exit: 0 }, () => toPr(root, "REQ-010"));
        },
        // The clock stands still until the child ended, so that the speed of this machine changes nothing.
        onSleep: ({ children: [first], clock }) => {
          if (first === undefined || first.call.endedAt !== undefined) return;
          if (clock.now >= first.call.at + wrongAt) writeFileSync(join(root, BACKLOG), "format: 1\norder: [REQ-099]\n");
          if (clock.now < first.call.at + endsAt) return;
          clock.now = first.call.at + endsAt;
          first.end({ exit: 0 }, async () => {
            for (const request of built) await toPr(root, request);
          });
        },
      });
      const start = h.clock.now;
      await appendLine(root, STEPS, { ...stepLine("REQ-010", "schedule_resumed"), at: iso(start - 1000) });
      let slow = false;
      const now = () => {
        if (slow && h.clock.now < start + endsAt + 8000) h.clock.now += 2000;
        return h.clock.now;
      };
      const machine = () => {
        plans.push(h.clock.now - start);
        slow ||= slowPlan && h.clock.now >= start + endsAt;
        return Promise.resolve(facts);
      };
      const { outcome } = await runSchedule(root, h.options({ maxStarts }), { ...h.ports, now, machine }, h.print);
      seen = {
        outcome,
        deferred: h.lines.filter((line) => line.startsWith("deferred ")),
        starts: h.spawns.map((call, index) => ({ request: requestOf(call.argv), at: call.at - start, plannedAt: startPlans[index] })),
        end: h.clock.now - start,
        plans: plans.filter((at) => at < endsAt),
        shortWaits: h.sleeps.filter((sleep) => sleep.ms < 1000).length,
      };
    },
    { others: ["REQ-011"], ceiling: 2 },
  );
  if (seen === undefined) throw new Error("the run did not end");
  return seen;
}

describe("REQ-086/S-2 a run on a machine", () => {
  it("REQ-086/S-2/AC-5 starts the second build only once the load is gone, while the first one still runs", async () => {
    const { starts, sideBySide } = await runOnMachine(90_000);
    expect(starts.map((item) => item.request)).toEqual(["REQ-010", "REQ-011"]);
    expect(starts[1]?.at).toBeGreaterThanOrEqual(90_000);
    expect(sideBySide).toBe(true);
  });

  it("REQ-086/S-2/AC-5 on an idle machine, leaves the first build 60 s to settle, by its record", async () => {
    const { starts, sideBySide } = await runOnMachine(0);
    expect(starts.map((item) => item.request)).toEqual(["REQ-010", "REQ-011"]);
    expect((starts[1]?.at ?? 0) - (starts[0]?.at ?? 0)).toBeGreaterThanOrEqual(60_000);
    expect(sideBySide).toBe(true);
  });

  it("REQ-086/S-2/AC-3 starts the next ready build at once on a loaded machine when nothing runs and the better ranked one is deferred, and says so once", async () => {
    const deferred = ["deferred REQ-010: written 1 s ago by another command"];
    const eleven = { request: "REQ-011", at: 0 };
    // The load holds REQ-010 back at the read of 30 s: the deferral stays, and its line is not printed again.
    expect(await runDeferred({ endsAt: 40_000, facts: LOADED })).toMatchObject({ outcome: "idle", deferred, starts: [eleven, { request: "REQ-010", at: 59_000 }] });
    // Nothing is left to start once REQ-010 is at its `pr` stage too: the run ends without waiting for the end of the deferral.
    const over = await runDeferred({ endsAt: 40_000, facts: LOADED, built: ["REQ-011", "REQ-010"] });
    expect(over).toMatchObject({ outcome: "idle", deferred, starts: [eleven] });
    expect(over.end).toBeLessThan(59_000);
    // The end of the deferral asks for one plan, also when the load or `--max-starts` holds REQ-010 back.
    const plans = [0, 0, 30_000, 59_000];
    expect(await runDeferred({ endsAt: 80_000, facts: LOADED })).toMatchObject({ outcome: "idle", deferred, plans, shortWaits: 0 });
    expect(await runDeferred({ endsAt: 80_000, maxStarts: 1 })).toMatchObject({ outcome: "max-starts", deferred, starts: [eleven], plans, shortWaits: 0 });
    // The deferral ends between the plan and the starts: the run does not end, it plans again and starts REQ-010.
    const late = await runDeferred({ endsAt: 54_000, facts: LOADED, slowPlan: true });
    expect({ outcome: late.outcome, deferred: late.deferred, starts: late.starts.map((item) => item.request) }).toEqual({ outcome: "idle", deferred, starts: ["REQ-011", "REQ-010"] });
    // The plan made when REQ-011 ended still took REQ-010 as deferred, and counted no load for it: REQ-010 starts from a later one.
    expect(late.starts[1]?.plannedAt).toBeGreaterThanOrEqual(59_000);
    // A halted run does not plan any more, and waits a second at a time until REQ-011 ends.
    expect(await runDeferred({ endsAt: 80_000, facts: LOADED, wrongAt: 10_000 })).toMatchObject({ outcome: "refused", deferred, plans: [0, 0], shortWaits: 0 });
  });
});

/** Runs `fn` with the variable of the test workers set to `value` in the environment of this process, or without it. */
async function withWorkers<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const before = process.env[WORKERS];
  const set = (next: string | undefined): void => {
    if (next === undefined) Reflect.deleteProperty(process.env, WORKERS);
    else process.env[WORKERS] = next;
  };
  set(value);
  try {
    return await fn();
  } finally {
    set(before);
  }
}

/** What a test command that the kernel runs sees of the variable, on a project with this ceiling. */
async function commandSees(ceiling: number, value: string | undefined): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "fx-workers-")));
  try {
    await put(root, PROJECT, `format: 1\nscheduler:\n  max_parallel: ${String(ceiling)}\n`);
    const result = await withWorkers(value, () => runSandboxed("sh -c", [`echo "\${${WORKERS}-nothing}" > seen.txt`], root, { root }));
    expect(result.code, result.output).toBe(0);
    return (await readFile(join(root, "seen.txt"), "utf8")).trim();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** What the agent of a red step sees of the variable: its value, or `undefined`. */
async function agentSees(env: Readonly<Record<string, string>>): Promise<unknown> {
  let seen: unknown = "no agent ran";
  await withStoryRepo(async (repo) => {
    const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
    for (const step of ["start", "red"]) {
      const result = await fx(["story", step, TARGET], repo.root, { ...fake.env, ...env });
      expect(result.code, result.stdout + result.stderr).toBe(0);
    }
    const call = (await fake.calls()).find((item) => "prompt" in item);
    if (call !== undefined) seen = call["testWorkers"];
  });
  return seen;
}

afterAll(removePreflightRepos);

describe("REQ-086/S-2 the test workers", () => {
  it("REQ-086/S-2/AC-8 a test command gets a third of the cores at a ceiling of 8 and nothing at 1, and a value that is set at both", async () => {
    expect({
      "unset at 8": await commandSees(8, undefined),
      "unset at 1": await commandSees(1, undefined),
      "2 at 8": await commandSees(8, "2"),
      "2 at 1": await commandSees(1, "2"),
    }).toEqual({ "unset at 8": SHARE, "unset at 1": "nothing", "2 at 8": "2", "2 at 1": "2" });
  });

  it("REQ-086/S-2/AC-8 an agent run gets them too, on a project without the key", async () => {
    const [unset, set] = await Promise.all([agentSees({}), agentSees({ [WORKERS]: "2" })]);
    expect({ unset, set }).toEqual({ unset: SHARE, set: "2" });
  });

  it("REQ-086/S-2/AC-8 a step of the preflight gets them too", async () => {
    const { clone, marks } = preflightRepo({ "test:linux": "node test/linux.mjs" }, { [PROJECT]: "format: 1\nscheduler:\n  max_parallel: 8\n" }, (folder) => ({
      "main.txt": "changed\n",
      "test/linux.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(folder, "workers"))}, process.env.${WORKERS} ?? "nothing");\n`,
    }));
    // `run` passes on no variable of Vitest: the preflight starts without a number of workers.
    const result = await run(join(repoRoot, "scripts", "preflight.sh"), [], clone);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(await readFile(join(marks, "workers"), "utf8")).toBe(SHARE);
  });
});
