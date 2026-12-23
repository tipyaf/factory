import { spawn as spawnChild } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { acquireLease, releaseLease } from "../../../src/loop/schedule-lock.ts";
import { realPorts } from "../../../src/loop/schedule-ports.ts";
import { DARWIN, exists, LEASE, leaseText, makeSchedulerFolder, writeDated } from "../../support/schedule-lease.ts";
import { removeRiskHome, makeRiskHome, riskEnv } from "../../support/risk-home.ts";
import { CHILDREN, GATES, STEPS } from "../../support/schedule-run.ts";
import { put, text } from "../../support/schedule-state.ts";
import { ACTOR_MISSING, fx, git, jsonLines, PROJECT_FILES, REQ, STORY, withoutTestChecks, withStoryRepo } from "../../support/story-repo.ts";
import { repoRoot, type RunResult } from "../../support/temp-workspace.ts";

/**
 * A `PATH` with node, git and the system tools, and no `claude`. REQ-051/S-4: these tests compare the whole output of
 * `fx schedule run` exactly, so the children get a temporary HOME with a valid box guard record and an ignored FX_BOX_RISK_FILE
 * (support/risk-home.ts); HOME is set once the folder exists. No assertion changes.
 */
const NO_CLAUDE: Record<string, string> = { PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"), FX_CLAUDE_BIN: "/nonexistent/claude" };
let riskHome = "";

beforeAll(async () => {
  riskHome = await makeRiskHome();
  Object.assign(NO_CLAUDE, riskEnv(riskHome));
});

afterAll(async () => {
  await removeRiskHome(riskHome);
});

function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

function lines(textOut: string): string[] {
  return textOut.split("\n").filter((line) => line !== "");
}

/** Rewrites the `at` of every record of `path` to an hour before now, leaving the rest of each record as it is. */
async function age(root: string, path: string): Promise<void> {
  const records = await jsonLines(root, path);
  if (records.length === 0) return;
  const at = new Date(Date.now() - 3_600_000).toISOString();
  await put(root, path, records.map((record) => JSON.stringify({ ...record, at })).join("\n") + "\n");
}

async function fileOrNone(root: string, path: string): Promise<string | undefined> {
  return readFile(join(root, path), "utf8").catch(() => undefined);
}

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
