import { spawn as spawnChild } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acquireLease, releaseLease } from "../../../src/loop/schedule-lock.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import { runSchedule } from "../../../src/loop/schedule-run.ts";
import { DARWIN, exists, LEASE, leaseText, makeSchedulerFolder, modeOf, writeDated } from "../../support/schedule-lease.ts";
import { leavingTransport, MERGE, onCall, refsOf, scriptedGit, SYNC_FOLDER, textsOf, withOrigin } from "../../support/origin-repo.ts";
import { onlyGit } from "../../support/failing-git.ts";
import { removeRiskHome, makeRiskHome, riskEnv } from "../../support/risk-home.ts";
import { age, CHILDREN, fakePorts, GATES, iso, requestOf, RUNS, STEPS, toPr, withRunRepo } from "../../support/schedule-run.ts";
import { put, stepLine, text } from "../../support/schedule-state.ts";
import { QUESTIONS } from "../../support/screen-question.ts";
import { NO_PROBE_LINE, passingAfterAnswer, plans, REFUSAL_REASON, SECURITY_LINE, withNewBug } from "../../support/new-request.ts";
import { judges } from "../../support/spec-correct.ts";
import { alive, endWithin, leftAfter, tableEnv, until, withProcesses } from "../../support/signals.ts";
import { ACTOR_MISSING, appendLine, fakeClaude, fx, git, jsonLines, MAIN, PROJECT_FILES, REQ, STORY, withoutTestChecks, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

/**
 * A `PATH` with node, git (`onlyGit`) and the system tools, and no `claude`. REQ-051/S-4: these tests compare the whole output of
 * `fx schedule run` exactly, so the children get a temporary HOME with a valid box guard record and an ignored FX_BOX_RISK_FILE
 * (support/risk-home.ts); HOME is set once the folder exists. No assertion changes.
 */
const NO_CLAUDE: Record<string, string> = { PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"), FX_CLAUDE_BIN: "/nonexistent/claude" };
const SYSTEM_PATH = NO_CLAUDE["PATH"] ?? "";
let riskHome = "";
let gitFolder = "";

beforeAll(async () => {
  riskHome = await makeRiskHome();
  gitFolder = await onlyGit(await mkdtemp(join(tmpdir(), "fx-git-")));
  Object.assign(NO_CLAUDE, riskEnv(riskHome), { PATH: `${gitFolder}:${SYSTEM_PATH}` });
});

afterAll(async () => {
  await removeRiskHome(riskHome);
  await rm(gitFolder, { recursive: true, force: true });
});

function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

function lines(textOut: string): string[] {
  return textOut.split("\n").filter((line) => line !== "");
}

async function fileOrNone(root: string, path: string): Promise<string | undefined> {
  return readFile(join(root, path), "utf8").catch(() => undefined);
}

describe("the PATH of these tests", () => {
  it("REQ-074/S-6 gives fx a git that is not the launcher of macOS, and no claude", async () => {
    const found = await run("which", ["git", "claude"], tmpdir(), NO_CLAUDE);
    expect(lines(found.stdout)).toEqual([join(gitFolder, "git")]);
    expect((await run("git", ["--version"], tmpdir(), NO_CLAUDE)).stdout).toMatch(/^git version /);
    expect(await readFile(join(gitFolder, "git"), "utf8")).not.toContain("'/usr/bin/git'");
  });
});

describe("fx schedule run", () => {
  it("REQ-033/S-9/AC-1 the real command chains the two story gates and records each one", async () => {
    await withStoryRepo(async ({ root }) => {
      for (const path of [STORY, `${REQ}/stories/S-2.md`]) {
        await put(root, path, (await text(root, path)).replace("## Behaviour\n", "## Behaviour\nIt also rounds.\n"));
      }
      await age(root, GATES);
      await age(root, STEPS);
      const gatesBefore = await jsonLines(root, GATES);
      const stepsBefore = await fileOrNone(root, STEPS);

      const result = await fx(["schedule", "run", "--max-starts", "2"], root, NO_CLAUDE);

      if (!DARWIN) {
        expect(result.code, output(result)).toBe(1);
        expect(output(result)).toContain("SCHEDULE_PLATFORM");
        expect(await fileOrNone(root, STEPS)).toBe(stepsBefore);
        expect(await jsonLines(root, GATES)).toEqual(gatesBefore);
        expect(await exists(join(root, ".fx"))).toBe(false);
        return;
      }
      expect(result.code, output(result)).toBe(1);
      const printed = lines(output(result));
      expect(printed.filter((line) => line.startsWith("started ") || line.startsWith("ended "))).toEqual([
        "started REQ-010 specs: fx gate specs REQ-010/S-1",
        "ended REQ-010 specs: done",
        "started REQ-010 specs: fx gate specs REQ-010/S-2",
        "ended REQ-010 specs: done",
      ]);
      expect(output(result)).toContain("SCHEDULE_MAX_STARTS");
      expect(printed.at(-1)).toBe("schedule max-starts: 2 started, 2 ended");

      const records = (await jsonLines(root, STEPS)).filter((record) => record["step"] === "scheduled" || record["step"] === "schedule_ended");
      const s1 = ["gate", "specs", "REQ-010/S-1"];
      const s2 = ["gate", "specs", "REQ-010/S-2"];
      expect(records.map((record) => [record["step"], record["target"], record["stage"], record["command"]])).toEqual([
        ["scheduled", "REQ-010", "specs", s1],
        ["schedule_ended", "REQ-010", "specs", s1],
        ["scheduled", "REQ-010", "specs", s2],
        ["schedule_ended", "REQ-010", "specs", s2],
      ]);
      for (const record of records) {
        expect(record["level"]).toBe("L0");
        expect(Object.hasOwn(record, "deviations")).toBe(false);
      }
      for (const record of records.filter((item) => item["step"] === "schedule_ended")) {
        expect(record["exit"]).toBe(0);
        expect(record["reason"]).toBe("done");
      }

      const added = (await jsonLines(root, GATES)).slice(gatesBefore.length);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([
        ["specs", "REQ-010/S-1", "pass"],
        ["specs", "REQ-010/S-2", "pass"],
      ]);
      const status = await fx(["--json", "schedule", "status", "REQ-010"], root, NO_CLAUDE);
      const standing = (JSON.parse(status.stdout) as { requests: Record<string, unknown>[] }).requests[0];
      expect((standing?.["states"] as Record<string, unknown> | undefined)?.["specs"]).toBe("skipped");
      expect(standing?.["current"]).toBe("build");

      expect(await exists(join(root, LEASE))).toBe(false);
      const children = await fileOrNone(root, CHILDREN);
      if (children !== undefined) expect((JSON.parse(children) as { children: unknown[] }).children).toEqual([]);
    });
  });

  it("REQ-033/S-9/AC-1 the real spawn port gives the cwd, a closed standard input, a group of its own and the captured text", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-spawn-")));
    try {
      const script = join(dir, "probe.mjs");
      await writeFile(
        script,
        [
          'import { fstatSync, statSync } from "node:fs";',
          'let stdin = "closed";',
          "try {",
          "  const fd = fstatSync(0);",
          '  if (!(fd.isCharacterDevice() && fd.rdev === statSync("/dev/null").rdev)) stdin = "open";',
          "} catch {",
          '  stdin = "closed";',
          "}",
          'process.stdout.write(`cwd ${process.cwd()}\\nstdin ${stdin}\\nargs ${process.argv.slice(2).join("|")}\\nbell\\u0007end\\n`);',
          'process.stderr.write("x".repeat(5000) + "\\nlast\\n");',
          "setTimeout(() => undefined, 300);",
          "",
        ].join("\n"),
      );
      const work = join(dir, "work");
      await mkdir(work);
      const ports = realPorts({ execPath: process.execPath, script });

      const child = ports.spawn({ argv: ["one", "two words"], env: { ...process.env }, cwd: work });
      const pid = child.pid;
      expect(pid).toBeDefined();
      expect(() => process.kill(-(pid ?? 0), 0)).not.toThrow();
      const ended = await child.wait();

      expect(ended.exit).toBe(0);
      expect(ended.signal).toBeNull();
      expect(ended.error).toBeUndefined();
      expect(lines(ended.stdout)).toEqual([`cwd ${work}`, "stdin closed", "args one|two words", "bellend"]);
      expect(ended.stderr).toHaveLength(4096);
      expect(ended.stderr.endsWith("x\nlast\n")).toBe(true);

      const plain = spawnChild(process.execPath, [script], { cwd: work, stdio: "ignore" });
      try {
        let code: string | undefined;
        try {
          process.kill(-(plain.pid ?? 0), 0);
        } catch (error) {
          code = (error as NodeJS.ErrnoException).code;
        }
        expect(code).toBe("ESRCH");
      } finally {
        await new Promise((settle) => plain.on("close", settle));
      }

      const missing = realPorts({ execPath: join(dir, "no-such-node"), script }).spawn({ argv: [], env: { ...process.env }, cwd: work });
      const failed = await missing.wait();
      expect(failed.exit).toBeNull();
      expect(failed.error).toBeDefined();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("REQ-033/S-9/AC-7 bad values, an unknown flag, no repository and a held lease are refused and start nothing", async () => {
    await withStoryRepo(async ({ root }) => {
      const stepsBefore = await fileOrNone(root, STEPS);
      for (const args of [["--max-starts", "0"], ["--max-starts", "101"], ["--max-starts", "x"], ["--frobnicate"]]) {
        const usage = await fx(["schedule", "run", ...args], root, NO_CLAUDE);
        expect(usage.code, `${args.join(" ")}\n${output(usage)}`).toBe(2);
        expect(usage.stderr).toContain("fx schedule run");
        expect(usage.stdout).not.toContain("started ");
      }
      expect(await exists(join(root, ".fx"))).toBe(false);
      expect(await fileOrNone(root, STEPS)).toBe(stepsBefore);

      const outside = await realpath(await mkdtemp(join(tmpdir(), "fx-nowhere-")));
      try {
        const nowhere = await fx(["schedule", "run"], outside, NO_CLAUDE);
        expect(nowhere.code, output(nowhere)).toBe(2);
        expect(nowhere.stderr).toContain(`no .factory folder found in ${outside} or above`);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }

      if (DARWIN) {
        const acquired = await acquireLease(root);
        if (!acquired.ok) throw new Error(`expected a lease, got ${JSON.stringify(acquired.problems)}`);
        try {
          const held = await fx(["schedule", "run"], root, NO_CLAUDE);
          expect(held.code, output(held)).toBe(1);
          expect(output(held)).toContain("SCHEDULE_LOCK_HELD");
        } finally {
          await releaseLease(root, acquired.lease);
        }
      } else {
        await makeSchedulerFolder(root);
        await writeDated(root, LEASE, leaseText({ pid: process.pid, host: hostname() }), Date.now());
        const held = await fx(["schedule", "run"], root, NO_CLAUDE);
        expect(held.code, output(held)).toBe(1);
        expect(output(held)).toContain("SCHEDULE_PLATFORM");
      }
      expect(await fileOrNone(root, STEPS)).toBe(stepsBefore);
    });
  });

  it("REQ-033/S-9/AC-7 --json on a repository with no request prints one document and nothing else", async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-empty-")));
    const root = join(parent, "demo");
    try {
      const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
      await put(root, ".factory/project.yaml", PROJECT_FILES[".factory/project.yaml"] ?? "");
      await put(root, ".factory/profiles/node-ts.yaml", profile);
      await mkdir(join(root, ".factory", "requests"));
      await git(["init", "-q", "-b", "main"], root);
      await git(["config", "user.name", "Ada"], root);
      await git(["config", "user.email", "ada@example.com"], root);
      await git(["add", "-A"], root);
      await git(["commit", "-q", "-m", "initial"], root);

      const result = await fx(["--json", "schedule", "run"], root, NO_CLAUDE);
      const doc = JSON.parse(result.stdout) as Record<string, unknown>;
      if (!DARWIN) {
        expect(result.code, output(result)).toBe(1);
        expect(doc["outcome"]).toBe("refused");
        expect((doc["problems"] as { code: string }[]).map((item) => item.code)).toEqual(["SCHEDULE_PLATFORM"]);
        expect(doc["started"]).toEqual([]);
        expect(await exists(join(root, ".fx"))).toBe(false);
        return;
      }
      expect(result.code, output(result)).toBe(0);
      expect(doc["outcome"]).toBe("idle");
      expect(doc["started"]).toEqual([]);
      expect(doc["ended"]).toEqual([]);
      expect(doc["problems"]).toEqual([]);
      expect(doc["pausedUntil"]).toBeNull();
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("REQ-033/S-9/AC-1 the real spawn port removes the C1 control characters from what it keeps", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-c1-")));
    try {
      const script = join(dir, "child.mjs");
      // U+009B is the 8-bit CSI: "\u009b2J" clears a terminal that reads C1 controls; U+0085 is NEL
      await writeFile(script, 'process.stdout.write("a\\u009b2Jb\\u0085c\\n"); process.stderr.write("\\u009b31mred\\n");\n');
      const ended = await realPorts({ execPath: process.execPath, script }).spawn({ argv: [], env: { ...process.env }, cwd: dir }).wait();

      expect(ended.exit).toBe(0);
      expect(ended.stdout).toBe("a2Jbc\n");
      expect(ended.stderr).toBe("31mred\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("REQ-056/S-4 fx schedule run needs an actor", () => {
  it("REQ-056/S-4/AC-5 is refused without an actor before the lease and any child, also when only story runs would start", async () => {
    await withStoryRepo(async ({ root, worktrees }) => {
      const env = { ...NO_CLAUDE, FX_ACTOR: "" };
      const stepsBefore = await fileOrNone(root, STEPS);

      const plan = await fx(["schedule", "plan"], root, env);
      expect(plan.code, output(plan)).toBe(0);
      expect(plan.stdout).toContain("fx request run REQ-010");
      const usage = await fx(["schedule", "run", "--max-starts", "x"], root, env);
      expect(usage.code, output(usage)).toBe(2);
      const outside = await fx(["schedule", "run"], dirname(root), env);
      expect(outside.code, output(outside)).toBe(2);

      const json = await fx(["schedule", "run", "--max-starts", "1", "--json"], root, env);
      expect(json.code, output(json)).toBe(1);
      expect(JSON.parse(json.stdout)).toEqual({ problems: [{ path: "", ...ACTOR_MISSING }] });

      const plain = await fx(["schedule", "run", "--max-starts", "1"], root, env);
      expect(plain.code, output(plain)).toBe(1);
      expect(lines(plain.stderr)).toContain(`${ACTOR_MISSING.code} ${ACTOR_MISSING.message}`);
      expect(plain.stdout).toBe("");

      expect(await exists(join(root, LEASE))).toBe(false);
      expect(await exists(join(root, CHILDREN))).toBe(false);
      expect(await exists(worktrees)).toBe(false);
      expect(await fileOrNone(root, STEPS)).toBe(stepsBefore);
    });
  });
});

const SEEN = ".fx/scheduler/seen.json";
const SHRUNK = "SCHEDULE_STATE_SHRUNK";

/** A scheduler that started one child, ten minutes ago, and ended: `ends` is how that child ended. */
async function endedScheduler(root: string, ends: "done" | "failed"): Promise<string[]> {
  await age(root, GATES);
  const h = fakePorts(root, {
    clock: { now: Math.floor(Date.now() / 1000) * 1000 - 600_000 },
    onSpawn: (child) => {
      if (ends === "failed") child.end({ exit: 1 });
      else child.end({ exit: 0 }, () => toPr(root, requestOf(child.call.argv)));
    },
  });
  const result = await runSchedule(root, h.options(), h.ports, h.print);
  expect(result.outcome).toBe("idle");
  expect(result.ended.map((unit) => unit.reason)).toEqual([ends]);
  return lines(await text(root, STEPS));
}

function scheduleRun(root: string, args: readonly string[] = [], env: Readonly<Record<string, string>> = {}): Promise<RunResult> {
  return fx(["schedule", "run", ...args], root, { ...NO_CLAUDE, ...tableEnv(), ...env });
}

interface RunDocument {
  readonly outcome: string;
  readonly started: readonly unknown[];
  readonly problems: readonly { readonly code: string; readonly message: string }[];
}

/** `fx schedule run` is refused for its state, starts nothing and leaves `steps.jsonl` as it is; its one problem as text. */
async function refusedRun(root: string, what: string): Promise<string> {
  const before = await fileOrNone(root, STEPS);
  const result = await scheduleRun(root, ["--json"]);
  expect(result.code, `${what}: ${output(result)}`).toBe(1);
  const document = JSON.parse(result.stdout) as RunDocument;
  expect(document.outcome, what).toBe("refused");
  expect(document.started, what).toEqual([]);
  expect(document.problems.map((item) => item.code), what).toEqual([SHRUNK]);
  expect(await fileOrNone(root, STEPS), what).toBe(before);
  return JSON.stringify(document.problems[0]);
}

describe("fx schedule run reads the record files", () => {
  it("REQ-074/S-5/AC-1 a torn last line does not stop the scheduler, which names it once, without its text", async () => {
    await withRunRepo(async ({ root }) => {
      await toPr(root, "REQ-010");
      await age(root, GATES);
      const whole = await text(root, STEPS);
      await put(root, STEPS, `${whole}{"at":"2026-12-19T10:00:00.000Z","note":"torn-secret`);

      const result = await scheduleRun(root);

      expect(result.code, output(result)).toBe(0);
      const named = lines(output(result)).filter((line) => line.includes("STATE_TORN_LINE"));
      expect(named).toHaveLength(1);
      expect(named[0]).toContain(STEPS);
      expect(named[0]).toMatch(new RegExp(`\\b${String(lines(whole).length + 1)}\\b`));
      expect(output(result)).not.toContain("torn-secret");
    });
  });
});

describe("fx schedule run after records disappeared", () => {
  it("REQ-074/S-5/AC-4 an emptied file, a line removed and a deleted file refuse the run; another order with one more line does not", async () => {
    await withRunRepo(async ({ root }) => {
      const known = await endedScheduler(root, "done");
      expect(known.length).toBeGreaterThanOrEqual(4);
      const whole = await text(root, STEPS);
      const cases: readonly { readonly what: string; readonly missing: number; readonly change: () => Promise<void> }[] = [
        { what: "emptied", missing: known.length, change: () => put(root, STEPS, "") },
        { what: "one line removed", missing: 1, change: () => put(root, STEPS, `${known.filter((_, index) => index !== 1).join("\n")}\n`) },
        { what: "deleted", missing: known.length, change: () => rm(join(root, STEPS)) },
      ];
      for (const { what, missing, change } of cases) {
        await change();
        const problem = await refusedRun(root, what);
        expect(problem, what).toContain(STEPS);
        expect(problem, what).toMatch(new RegExp(`\\b${String(missing)}\\b`));
        await put(root, STEPS, whole);
      }

      const [first = "", second = "", ...rest] = known;
      await put(root, STEPS, `${[second, first, ...rest, JSON.stringify(stepLine("REQ-010/S-2", "landed"))].join("\n")}\n`);
      const runs = await scheduleRun(root, ["--json"]);
      expect(runs.code, output(runs)).toBe(0);
      expect((JSON.parse(runs.stdout) as RunDocument).outcome).toBe("idle");
    });
  });

  it("REQ-074/S-5/AC-4 the remembered lines are in a private file, and one that cannot be read refuses the run", async () => {
    await withRunRepo(async ({ root }) => {
      await endedScheduler(root, "done");
      expect(await modeOf(join(root, SEEN))).toBe(0o600);
      await writeFile(join(root, SEEN), '{"format":1,');
      await refusedRun(root, "a cut seen.json");
    });
  });
});

const AMENDMENTS = ".factory/state/amendments.jsonl";

describe("fx schedule run after an amendment record disappeared", () => {
  it("REQ-076/S-2/AC-6 a lost amendment line refuses the run, and a seen.json written before the file was watched does not", async () => {
    await withRunRepo(async ({ root }) => {
      await appendLine(root, AMENDMENTS, { at: "2026-12-19T10:00:00.000Z", level: "L0", target: "REQ-010", reason: "Ada changed the Need", files: [] });
      await endedScheduler(root, "done");
      await put(root, AMENDMENTS, "");
      expect(await refusedRun(root, "the amendment removed")).toContain(AMENDMENTS);

      // The same state, remembered by a scheduler that did not watch the file yet.
      const seen = JSON.parse(await text(root, SEEN)) as { readonly files: Readonly<Record<string, unknown>> };
      expect(Object.keys(seen.files)).toContain(AMENDMENTS);
      const files = Object.fromEntries(Object.entries(seen.files).filter(([path]) => path !== AMENDMENTS));
      await writeFile(join(root, SEEN), JSON.stringify({ ...seen, files }));
      const older = await scheduleRun(root, ["--json"]);
      expect(older.code, output(older)).toBe(0);
      expect((JSON.parse(older.stdout) as RunDocument).problems).toEqual([]);
    });
  });
});

/**
 * Moves every record of the run back by two minutes, and forgets the lines the scheduler saw: the next `fx schedule run` defers nothing.
 * All the files together: the records keep their order in time, which tells what an answer or an amendment followed.
 */
async function backdate(root: string): Promise<void> {
  await rm(join(root, SEEN));
  for (const path of [GATES, STEPS, RUNS, QUESTIONS, AMENDMENTS]) {
    const records = await jsonLines(root, path);
    if (records.length === 0) continue;
    await put(root, path, records.map((record) => JSON.stringify({ ...record, at: iso(Date.parse(String(record["at"])) - 120_000) })).join("\n") + "\n");
  }
}

describe("fx schedule run on a request made by fx request new", () => {
  it("REQ-076/S-2/AC-5 a W3 bug passes its specs gate with the two lines of the spec writer and no hand edit", { timeout: 120_000 }, async () => {
    await withNewBug(async ({ root, id, requestPath, fake }) => {
      const main = await git(["rev-parse", "main"], root);

      const result = await scheduleRun(root, ["--json", "--max-starts", "3"], fake.env);

      const document = JSON.parse(result.stdout) as RunDocument;
      const stages = [["spec", "breakdown", id, "--ask"], ["spec", "architect", id], ["spec", "write", id, "--ask"]];
      const steps = await jsonLines(root, STEPS);
      const ended = steps.filter((record) => record["step"] === "schedule_ended");
      expect(ended.map((record) => [record["command"], record["reason"]]), output(result)).toEqual(stages.map((command) => [command, "done"]));
      expect(document.started).toHaveLength(3);

      const gate = (await jsonLines(root, GATES)).findLast((record) => record["stage"] === "specs" && record["target"] === id);
      expect(gate?.["result"], JSON.stringify(gate)).toBe("pass");
      const request = lines(await text(root, requestPath));
      expect(request).toContain(SECURITY_LINE);
      expect(request).toContain(NO_PROBE_LINE);
      const written = steps.filter((record) => record["step"] === "spec_written");
      expect(written.map((record) => [record["result"], record["notes"]])).toEqual([["pass", [SECURITY_LINE, NO_PROBE_LINE]]]);

      expect(steps.map((record) => record["step"])).not.toContain("schedule_resumed");
      expect(await git(["rev-parse", "main"], root)).toBe(main);
    });
  });

  it("REQ-076/S-3/AC-4 a W3 bug refused before and by the verifier passes its specs gate with no hand edit", { timeout: 180_000 }, async () => {
    await withNewBug(
      async ({ root, id, requestPath, fake }) => {
        const main = await git(["rev-parse", "main"], root);

        const result = await scheduleRun(root, ["--json", "--max-starts", "3"], fake.env);

        const steps = await jsonLines(root, STEPS);
        const ended = steps.filter((record) => record["step"] === "schedule_ended");
        expect(ended.map((record) => [record["command"], record["reason"]]), output(result)).toEqual([
          [["spec", "breakdown", id, "--ask"], "done"],
          [["spec", "architect", id], "done"],
          [["spec", "write", id, "--ask"], "done"],
        ]);
        const corrections = steps.filter((record) => record["step"] === "spec_correction");
        expect(corrections.map((record) => [record["target"], record["stage"], record["round"]])).toEqual([
          [id, "specs", 1],
          [id, "specs", 2],
        ]);
        const gate = (await jsonLines(root, GATES)).findLast((record) => record["stage"] === "specs" && record["target"] === id);
        expect(gate?.["result"], JSON.stringify(gate)).toBe("pass");
        expect(lines(await text(root, requestPath))).toContain(NO_PROBE_LINE);
        expect(steps.map((record) => record["step"])).not.toContain("schedule_resumed");
        expect(await git(["rev-parse", "main"], root)).toBe(main);
      },
      { refusals: true },
    );
  });

  it("REQ-076/S-4/AC-4 what two rounds do not correct waits for an answer, and the next run goes on with it", { timeout: 300_000 }, async () => {
    await withNewBug(
      async (bug) => {
        const { root, id, fake } = bug;
        const write = ["spec", "write", id, "--ask"];

        const first = await scheduleRun(root, ["--json", "--max-starts", "6"], fake.env);

        expect(first.code, output(first)).toBe(0);
        const before = await jsonLines(root, STEPS);
        const ended = before.filter((record) => record["step"] === "schedule_ended");
        expect(ended.map((record) => [record["command"], record["reason"]]), output(first)).toEqual([
          [["spec", "breakdown", id, "--ask"], "done"],
          [["spec", "architect", id], "done"],
          [write, "done"],
        ]);
        expect(before.filter((record) => record["step"] === "spec_correction").map((record) => record["round"])).toEqual([1, 2]);
        const [asked, ...others] = await jsonLines(root, QUESTIONS);
        expect(others).toEqual([]);
        expect(asked).toMatchObject({ record: "question", id: "Q-1", target: id, agent: "kernel", stage: "specs", topic: "correction" });
        expect(output(await fx(["inbox"], root))).toContain(REFUSAL_REASON);

        // Nothing starts and nothing more is asked while the question is open.
        const waiting = await scheduleRun(root, ["--json"], fake.env);
        expect((JSON.parse(waiting.stdout) as RunDocument).started, output(waiting)).toEqual([]);
        expect(await jsonLines(root, QUESTIONS)).toHaveLength(1);

        const answer = "Give the number that half of 8 is.";
        const answered = await fx(["question", "answer", "Q-1", "--text", answer], root);
        expect(answered.code, output(answered)).toBe(0);
        const passing = await passingAfterAnswer(bug);
        await backdate(root);
        const second = await scheduleRun(root, ["--json", "--max-starts", "1"], passing.env);
        expect(output(second)).not.toMatch(/^deferred /m);

        const after = (await jsonLines(root, STEPS)).slice(before.length);
        const again = after.filter((record) => record["step"] === "schedule_ended");
        expect(again.map((record) => [record["command"], record["reason"]]), output(second)).toEqual([[write, "done"]]);
        expect(after.filter((record) => record["step"] === "spec_written")).toHaveLength(1);
        // The writer runs first: a refused text is not judged again unchanged.
        const prompts = await passing.prompts();
        expect(prompts).toHaveLength(3);
        expect(prompts[0]).toContain(answer);
        const gate = (await jsonLines(root, GATES)).findLast((record) => record["stage"] === "specs" && record["target"] === id);
        expect(gate?.["result"], JSON.stringify(gate)).toBe("pass");
        expect([...before, ...after].map((record) => record["step"])).not.toContain("schedule_resumed");
      },
      { asks: true },
    );
  });

  it("REQ-076/S-5/AC-5 after the answer the longer Need is judged once and the planner reads it, with no resume", { timeout: 180_000 }, async () => {
    await withNewBug(
      async ({ root, id, requestPath }) => {
        const breakdown = ["spec", "breakdown", id, "--ask"];
        const reason = "it does not say who sees the wrong number";
        const refusing = await fakeClaude(join(root, "..", "fake-refusing"), [judges(["need-described"], "need-described", reason)]);
        const first = await scheduleRun(root, ["--json", "--max-starts", "3"], refusing.env);
        const before = await jsonLines(root, STEPS);
        const endedIn = (records: readonly Record<string, unknown>[]): unknown[] =>
          records.filter((record) => record["step"] === "schedule_ended").map((record) => [record["command"], record["reason"]]);
        // The open question is a wait: the breakdown is started once.
        expect(endedIn(before), output(first)).toEqual([[breakdown, "done"]]);
        const [asked, ...others] = await jsonLines(root, QUESTIONS);
        expect(others).toEqual([]);
        expect(asked).toMatchObject({ record: "question", target: id, topic: "need" });
        const waiting = await scheduleRun(root, ["--json"], refusing.env);
        expect((JSON.parse(waiting.stdout) as RunDocument).started, output(waiting)).toEqual([]);

        const answer = "Ada, who bills 40 orders a day, sees it on each bill.";
        const answered = await fx(["question", "answer", String(asked?.["id"]), "--text", answer], root, { FX_ACTOR: "user" });
        expect(answered.code, output(answered)).toBe(0);
        expect(lines(await text(root, requestPath))).toContain(answer);
        const passing = await fakeClaude(join(root, "..", "fake-passing"), [judges(["need-described"]), plans(id), judges(["stories-sized", "mapping-faithful"])]);
        await backdate(root);
        const second = await scheduleRun(root, ["--json", "--max-starts", "1"], passing.env);
        expect(output(second)).not.toMatch(/^deferred /m);

        const steps = await jsonLines(root, STEPS);
        expect(endedIn(steps.slice(before.length)), output(second)).toEqual([[breakdown, "done"]]);
        const judged = steps.filter((record) => record["step"] === "need_judged");
        expect(judged.map((record) => record["result"])).toEqual(["fail", "pass"]);
        expect(judged[1]?.["need"]).not.toBe(judged[0]?.["need"]);
        expect(await refusing.prompts()).toHaveLength(1);
        // The verifier on the Need, the planner, then the verifier on the breakdown.
        const prompts = await passing.prompts();
        expect(prompts).toHaveLength(3);
        expect(prompts[0]).toContain(answer);
        expect(prompts[1]).toContain(answer);
        expect(steps.findLast((record) => record["step"] === "breakdown_written")?.["result"]).toBe("pass");
        expect(steps.map((record) => record["step"])).not.toContain("schedule_resumed");
      },
      { verify: "specs, breakdown" },
    );
  });
});

/** Both stories changed since their gate, so the plan starts `fx gate specs`; then a scheduler that ended, and `steps.jsonl` emptied. */
async function withEmptiedSteps(fn: (root: string, missing: number) => Promise<void>): Promise<void> {
  await withRunRepo(async ({ root }) => {
    for (const path of [STORY, `${REQ}/stories/S-2.md`]) {
      await put(root, path, (await text(root, path)).replace("## Behaviour\n", "## Behaviour\nIt also rounds.\n"));
    }
    const known = await endedScheduler(root, "failed");
    await put(root, STEPS, "");
    await refusedRun(root, "emptied");
    await fn(root, known.length);
  });
}

describe("fx schedule run --accept-state", () => {
  it("REQ-074/S-5/AC-6 says how many lines it gave up and starts what the plan says; the next run is not refused", async () => {
    await withEmptiedSteps(async (root, missing) => {
      const plan = await fx(["schedule", "plan"], root, NO_CLAUDE);
      expect(plan.stdout, output(plan)).toContain("fx gate specs REQ-010/S-1");

      const accepted = await scheduleRun(root, ["--accept-state", "--max-starts", "1"]);
      const said = lines(output(accepted));
      expect(output(accepted)).not.toContain(SHRUNK);
      expect(said.filter((line) => /\blines?\b/.test(line) && new RegExp(`\\b${String(missing)}\\b`).test(line)), output(accepted)).toHaveLength(1);
      expect(said.filter((line) => /^(?:started|ended) /.test(line))).toEqual(["started REQ-010 specs: fx gate specs REQ-010/S-1", "ended REQ-010 specs: done"]);

      // The loop of `fx schedule run`, an hour later: the real one would first wait a minute after the record of the gate.
      const next = fakePorts(root, {
        onSpawn: (child) => {
          child.end({ exit: 1 });
        },
      });
      const result = await runSchedule(root, next.options(), next.ports, next.print);
      expect(result.problems.map((item) => item.code)).not.toContain(SHRUNK);
      expect(result.outcome).toBe("idle");
      expect(next.spawns.map((call) => call.argv)).toEqual([["gate", "specs", "REQ-010/S-2"]]);
    });
  });

  it("REQ-074/S-5/AC-6 is refused inside an agent run, and accepts nothing", async () => {
    await withEmptiedSteps(async (root) => {
      const seen = await text(root, SEEN);
      const agent = await scheduleRun(root, ["--accept-state"], { FX_AGENT_RUN: "1" });
      expect(agent.code, output(agent)).toBe(1);
      expect(output(agent)).toContain("SCHEDULE_AGENT_RUN");
      expect(output(agent)).not.toContain("started ");
      expect(await text(root, SEEN)).toBe(seen);
      await refusedRun(root, "after the agent");
    });
  });
});

const SOURCE = "packages/kernel/src/index.ts";
/** A source file that is not UTF-8. */
const LATIN = "packages/kernel/src/latin.ts";
const BUILD_CHECKLIST = ".factory/requests/REQ-010/checklists/build-S-1.yaml";

/** Writes LATIN with one byte that is no UTF-8 on its own. */
async function putLatin(root: string, letter: "\xe8" | "\xe9"): Promise<void> {
  await writeFile(join(root, LATIN), `// caf${letter}\n`, "latin1");
}

/** `fx --json schedule run` of the script `main`; nobody set `GIT_SSH_COMMAND`. */
async function runDocument(root: string, args: readonly string[] = [], main = MAIN): Promise<{ readonly result: RunResult; readonly document: RunDocument }> {
  const command = ["-u", "GIT_SSH_COMMAND", process.execPath, main, "--json", "schedule", "run", ...args];
  const result = await run("env", command, root, { ...NO_CLAUDE, ...tableEnv() });
  return { result, document: JSON.parse(result.stdout) as RunDocument };
}

/** Every ref but the one that the fetch may move. */
async function ownRefs(root: string): Promise<[string, string][]> {
  return Object.entries(await refsOf(root)).filter(([name]) => name !== "refs/remotes/origin/main");
}

describe("fx schedule run in a checkout that cannot follow origin", () => {
  it("REQ-074/S-6/AC-2 is refused with the code of its case, starts nothing and changes no file and no branch", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      await putLatin(root, "\xe9");
      await git(["add", LATIN], root);
      await git(["commit", "-q", "-am", "state: aged"], root);
      const origin = await withOrigin(root);
      // A person also maps main to a branch of their own: the fetch of the run leaves that one alone.
      await git(["config", "--add", "remote.origin.fetch", "+refs/heads/main:refs/heads/mirror"], root);
      await git(["branch", "mirror", "HEAD~1"], root);
      const base = await git(["rev-parse", "HEAD"], root);
      const story = await text(root, STORY);
      const source = await text(root, SOURCE);
      await origin.advance({ "docs/x.md": "# X\n", [STORY]: story.replace("Double and half.\n", "Double and half, on origin.\n") });
      await appendLine(root, STEPS, stepLine("REQ-010/S-1", "reviewed"));
      const cases: readonly { readonly code: string; readonly names?: string; readonly set: () => Promise<unknown>; readonly undo: () => Promise<unknown> }[] = [
        { code: "SYNC_DIRTY", names: SOURCE, set: () => put(root, SOURCE, `${source}export const dirty = 1;\n`), undo: () => put(root, SOURCE, source) },
        { code: "SYNC_DIRTY", names: LATIN, set: () => putLatin(root, "\xe8"), undo: () => putLatin(root, "\xe9") },
        { code: "SYNC_DIRTY", names: STORY, set: () => put(root, STORY, story.replace("Double and half.\n", "Double and half, here.\n")), undo: () => put(root, STORY, story) },
        {
          code: "SYNC_NOT_FAST_FORWARD",
          set: async () => {
            await put(root, "docs/here.md", "# Here\n");
            await git(["add", "docs/here.md"], root);
            await git(["commit", "-q", "-m", "only here"], root);
          },
          undo: async () => {
            await git(["reset", "-q", base], root);
            await rm(join(root, "docs"), { recursive: true });
          },
        },
        { code: "SYNC_WRONG_BRANCH", set: () => git(["switch", "-q", "-c", "elsewhere"], root), undo: () => git(["switch", "-q", "main"], root) },
        { code: "SYNC_FETCH_FAILED", set: () => origin.become("down"), undo: () => origin.become("up") },
      ];
      for (const { code, names, set, undo } of cases) {
        await set();
        const what = `${code} ${names ?? ""}`;
        const refs = await ownRefs(root);
        const texts = await textsOf(root);

        const { result, document } = await runDocument(root);

        expect(result.code, `${what}: ${output(result)}`).toBe(1);
        expect(document.outcome, what).toBe("refused");
        expect(document.problems.map((item) => item.code), what).toEqual([code]);
        if (names !== undefined) expect(JSON.stringify(document.problems[0]), what).toContain(names);
        expect(document.started, what).toEqual([]);
        expect(await textsOf(root), what).toEqual(texts);
        expect(await ownRefs(root), what).toEqual(refs);
        await undo();
      }
      // Each fetch was told to ask no question.
      const fetches = await origin.fetches();
      expect(fetches.length).toBeGreaterThanOrEqual(cases.length);
      expect(fetches.filter((fetch) => fetch.prompt !== "0" || !fetch.ssh.includes("BatchMode=yes"))).toEqual([]);

      // Another git holds the index: git refuses each step of the move, and every file is back.
      await put(root, BUILD_CHECKLIST, "local: only\n");
      const [refs, texts] = [await ownRefs(root), await textsOf(root)];
      await writeFile(join(root, ".git/index.lock"), "");
      const locked = await fx(["--json", "schedule", "run"], root, { ...NO_CLAUDE, ...tableEnv() });
      expect.soft(await textsOf(root), "index.lock").toEqual(texts);
      expect.soft(await ownRefs(root), "index.lock").toEqual(refs);
      expect.soft(await exists(join(root, SYNC_FOLDER)), "index.lock: .fx/sync is left").toBe(false);
      expect(locked.code, `index.lock: ${output(locked)}`).toBe(1);
      const document = JSON.parse(locked.stdout) as RunDocument;
      expect(document.outcome).toBe("refused");
      expect(document.problems).not.toEqual([]);
      expect(document.started).toEqual([]);
    });
  });

  it("REQ-074/S-6/AC-2 an origin that never answers is given up after 60 seconds, and its git with it", async () => {
    await withRunRepo(async ({ root }) => {
      await age(root, GATES);
      await toPr(root, "REQ-010");
      const origin = await withOrigin(root);
      await withProcesses(async (processes) => {
        // A fetch has ended when its git has, whatever its transport left behind.
        const answering = await git(["config", "remote.origin.uploadpack"], root);
        const leaving = await leavingTransport(root);
        await git(["config", "remote.origin.uploadpack", leaving.script], root);
        const beside = processes.start(["schedule", "run"], root, NO_CLAUDE);
        const left = await until("the process that the transport leaves", () => leaving.left());
        processes.add(left);
        // That process stays for ten minutes: fx did not wait for it, however slow the computer is.
        expect(await endWithin(beside, performance.now(), 60_000), beside.output()).toEqual({ code: 0, signal: null });
        expect(alive(left), "the process that the transport leaves").toBe(true);

        await git(["config", "remote.origin.uploadpack", answering], root);
        await origin.become("silent");
        const start = performance.now();
        const scheduler = processes.start(["--json", "schedule", "run"], root, NO_CLAUDE);
        const end = await endWithin(scheduler, start, 100_000);

        expect(end, scheduler.output()).toEqual({ code: 1, signal: null });
        expect(performance.now() - start).toBeGreaterThan(55_000);
        const document = JSON.parse(scheduler.stdout()) as RunDocument;
        expect(document.problems.map((item) => item.code)).toEqual(["SYNC_FETCH_FAILED"]);
        expect(document.started).toEqual([]);
        const pids = (await origin.fetches()).map((fetch) => fetch.pid);
        expect(pids).toHaveLength(1);
        expect(await leftAfter(pids, performance.now(), 5000)).toEqual([]);
      });
    });
  });
});

/** A checkout that holds the kernel it runs, with a lockfile, and whose plan starts a specs gate. */
async function withOwnKernel(fn: (root: string, main: string) => Promise<void>): Promise<void> {
  await withRunRepo(async ({ root }) => {
    const kernel = join(root, "packages/kernel");
    for (const name of ["src", "playbooks", "package.json"]) await cp(join(repoRoot, "packages/kernel", name), join(kernel, name), { recursive: true });
    await symlink(join(repoRoot, "packages/kernel/node_modules"), join(kernel, "node_modules"), "dir");
    await put(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    for (const path of [STORY, `${REQ}/stories/S-2.md`]) await put(root, path, (await text(root, path)).replace("## Behaviour\n", "## Behaviour\nIt also rounds.\n"));
    await age(root, GATES);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "the kernel"], root);
    await fn(root, join(kernel, "src/cli/main.ts"));
  });
}

describe("fx schedule run when main brings new kernel code", () => {
  it("REQ-074/S-6/AC-4 a changed file of the running kernel, then a changed lockfile, end the run as updated with nothing started", async () => {
    await withOwnKernel(async (root, main) => {
      const origin = await withOrigin(root);
      const steps = await fileOrNone(root, STEPS);
      const util = "packages/kernel/src/loop/util.ts";
      for (const [path, change] of [[util, `${await text(root, util)}// new\n`], ["pnpm-lock.yaml", "lockfileVersion: '9.1'\n"]] as const) {
        const target = await origin.advance({ [path]: change });
        const { result, document } = await runDocument(root, ["--max-starts", "1"], main);

        expect(document.outcome, `${path}: ${output(result)}`).toBe("updated");
        expect(result.code, path).toBe(0);
        expect(document.started, path).toEqual([]);
        expect(await git(["rev-parse", "main"], root), path).toBe(target);
        expect(await text(root, path)).toBe(change);
        expect(await fileOrNone(root, STEPS), path).toBe(steps);
      }
    });
  });

  it("REQ-074/S-6/AC-4 a changed document moves main and the run goes on", async () => {
    await withOwnKernel(async (root, main) => {
      const origin = await withOrigin(root);
      const target = await origin.advance({ "docs/x.md": "# X\n" });

      const { result, document } = await runDocument(root, ["--max-starts", "1"], main);

      expect(await git(["rev-parse", "main"], root), output(result)).toBe(target);
      expect(document.outcome).toBe("max-starts");
      expect(document.started).toMatchObject([{ request: "REQ-010", stage: "specs" }]);
    });
  });

  it("REQ-074/S-6/AC-4 a running fx state sync that brings the new code ends the run that waited for it as updated, with nothing started", async () => {
    await withOwnKernel(async (root, main) => {
      const origin = await withOrigin(root);
      const util = "packages/kernel/src/loop/util.ts";
      const target = await origin.advance({ [util]: `${await text(root, util)}// new\n` });
      const [hold, held] = [join(root, "..", "hold"), join(root, "..", "held")];
      await writeFile(hold, "");
      // The end of the test removes `hold` with its folder: no loop is left behind.
      const env = await scriptedGit(join(root, "..", "held-git"), { before: onCall(MERGE, `touch '${held}'; while [ -e '${hold}' ]; do sleep 0.1; done`) });
      await withProcesses(async (processes) => {
        const sync = processes.start(["state", "sync"], root, env, main);
        await until("the held merge", async () => ((await exists(held)) ? true : undefined));
        const scheduler = processes.start(["--json", "schedule", "run", "--max-starts", "1"], root, NO_CLAUDE, main);
        await until("the lease", async () => ((await exists(join(root, LEASE))) ? true : undefined));
        await rm(hold);
        expect(await endWithin(sync, performance.now(), 60_000), sync.output()).toEqual({ code: 0, signal: null });

        const end = await endWithin(scheduler, performance.now(), 60_000);

        const { outcome, started } = JSON.parse(scheduler.stdout()) as RunDocument;
        expect({ outcome, started }, scheduler.output()).toEqual({ outcome: "updated", started: [] });
        expect(end).toEqual({ code: 0, signal: null });
        expect(await git(["rev-parse", "main"], root)).toBe(target);
      });
    });
  });
});
