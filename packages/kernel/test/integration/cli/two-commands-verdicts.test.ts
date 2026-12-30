import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { judgeNeed } from "../../../src/loop/need-judge.ts";
import { judges, STORY_ITEMS } from "../../support/spec-correct.ts";
import { fx, jsonLines, MAIN, PROJECT_FILES, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { childEnv } from "../../support/temp-workspace.ts";
import { verdictEngine, writableWith, type EngineCall, type VerdictEngine } from "../../support/verdict-engine.ts";

const GATES = ".factory/state/gates.jsonl";
const VERIFY = `${PROJECT_FILES[".factory/project.yaml"] ?? ""}gates:\n  verify: [specs]\n`;
const [S1, S2] = ["REQ-010/S-1", "REQ-010/S-2"];
const [FIRST, SECOND] = [".fx/verdict.yaml", ".fx/verdict-2.yaml"];
const NAMES_SECOND = `\nWrite the verdict to ${SECOND}, not to ${FIRST}.`;
const REASON = "AC-1 has no observable result";

function verdictText(items: readonly string[], refused?: string): string {
  return judges(items, refused, REASON).write?.[FIRST] ?? "";
}

const PASS = verdictText(STORY_ITEMS);
const REFUSE = verdictText(STORY_ITEMS, "ac-verifiable");

const saved = process.env["FX_CLAUDE_BIN"];

afterEach(() => {
  if (saved === undefined) Reflect.deleteProperty(process.env, "FX_CLAUDE_BIN");
  else process.env["FX_CLAUDE_BIN"] = saved;
});

function withVerifiedRepo(fn: (repo: StoryRepo) => Promise<void>): Promise<void> {
  return withStoryRepo(async (repo) => {
    await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
    await fn(repo);
  });
}

/** The result of the last gate record of `target`, with the codes of its problems. */
async function lastGate(root: string, target: string): Promise<{ result: unknown; codes: string[] }> {
  const record = (await jsonLines(root, GATES)).filter((item) => item["target"] === target).at(-1);
  return { result: record?.["result"], codes: ((record?.["problems"] ?? []) as { code: string }[]).map((item) => item.code) };
}

/** The run could write the verdict file that its prompt named, and nothing else. */
function expectOnlyWritable(call: EngineCall): void {
  for (const tool of ["Write", "Edit"] as const) {
    const paths = writableWith(tool, call.args);
    expect(paths, `${call.name} ${tool}`).toHaveLength(1);
    expect(paths[0]?.endsWith(`/demo/${call.path}`), `${call.name} ${tool} ${String(paths[0])}`).toBe(true);
  }
}

/** Starts `fx gate specs` on `target`, kills it alone with `SIGKILL` once its engine runs, and gives the process ID of that engine. */
async function killedGate(root: string, target: string, engine: VerdictEngine): Promise<number> {
  const child = spawn(process.execPath, [MAIN, "gate", "specs", target], { cwd: root, env: childEnv(engine.env), stdio: "ignore" });
  const ended = new Promise((resolve) => child.once("close", resolve));
  try {
    await expect.poll(() => engine.calls(), { timeout: 60_000 }).toHaveLength(1);
  } finally {
    child.kill("SIGKILL");
    await ended;
  }
  const pid = (await engine.calls())[0]?.pid;
  if (pid === undefined) throw new Error("the engine did not log its process ID");
  return pid;
}

/** Kills a process that may have ended. */
function killLeft(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

describe("REQ-083/S-1 two verifications at once", () => {
  it("REQ-083/S-1/AC-5 each reads its own verdict, writes its own file alone, and keeps a verdict that is used again", async () => {
    await withVerifiedRepo(async ({ root }) => {
      const engine = await verdictEngine(join(root, "..", "engine"), [
        { name: "one", match: S1, verdict: PASS, until: ["one", "two"] },
        { name: "two", match: S2, verdict: REFUSE, until: ["one", "two"] },
      ]);
      const gates = (): Promise<unknown> => Promise.all([S1, S2].map((target) => fx(["gate", "specs", target], root, engine.env)));
      await gates();

      expect(await lastGate(root, S1)).toEqual({ result: "pass", codes: [] });
      expect(await lastGate(root, S2)).toEqual({ result: "fail", codes: ["VERIFIER_REFUSED"] });
      const calls = await engine.calls();
      expect(calls.map((call) => call.path).sort()).toEqual([SECOND, FIRST].sort());
      for (const call of calls) {
        expectOnlyWritable(call);
        expect(call.prompt.trimEnd().endsWith(NAMES_SECOND), call.name).toBe(call.path === SECOND);
      }
      for (const path of [FIRST, SECOND]) expect(existsSync(join(root, path)), path).toBe(false);

      // The key of a verdict does not depend on the file it was written to: no verifier runs again.
      await gates();
      expect(await engine.calls()).toHaveLength(2);
      expect((await lastGate(root, S1)).result).toBe("pass");
      expect((await lastGate(root, S2)).result).toBe("fail");
    });
  });

  it("REQ-083/S-1/AC-5 a verdict file left by a killed verification is never read", async () => {
    await withVerifiedRepo(async ({ root }) => {
      const engine = await verdictEngine(join(root, "..", "engine"), [
        { name: "one", match: S1, verdict: PASS, until: ["go"] },
        { name: "two", match: S2 },
      ]);
      const first = fx(["gate", "specs", S1], root, engine.env);
      try {
        await engine.marked("one");
        await mkdir(join(root, ".fx"), { recursive: true });
        await writeFile(join(root, SECOND), PASS);
        await fx(["gate", "specs", S2], root, engine.env);
        expect((await engine.calls()).map((call) => call.path)).toEqual([FIRST, SECOND]);
        expect(await lastGate(root, S2)).toEqual({ result: "fail", codes: ["VERDICT_INVALID"] });
        expect(existsSync(join(root, SECOND))).toBe(false);
        expect(await readFile(join(root, FIRST), "utf8")).toBe(PASS);
      } finally {
        await engine.mark("go");
        await first;
      }
      expect((await lastGate(root, S1)).result).toBe("pass");
    });
  });

  it("REQ-083/S-1/AC-6 the judge of the Need leaves the verdict file that another process claims", async () => {
    await withVerifiedRepo(async ({ root }) => {
      const engine = await verdictEngine(join(root, "..", "engine"), [
        { name: "other", match: S1, verdict: REFUSE, until: ["go"] },
        { name: "need", match: "Judge the Need", verdict: verdictText(["need-described"]) },
      ]);
      const other = fx(["gate", "specs", S1], root, engine.env);
      try {
        await engine.marked("other");
        Object.assign(process.env, engine.env);
        const outcome = await judgeNeed(root, "REQ-010", false);
        expect(outcome.problems).toEqual([]);
        expect(await readFile(join(root, FIRST), "utf8").catch(() => "removed")).toBe(REFUSE);
        const need = (await engine.calls()).filter((call) => call.name === "need");
        expect(need.map((call) => call.path)).toEqual([SECOND]);
        for (const call of need) expectOnlyWritable(call);
      } finally {
        await engine.mark("go");
        await other;
      }
      expect(await lastGate(root, S1)).toEqual({ result: "fail", codes: ["VERIFIER_REFUSED"] });
    });
  });

  it("REQ-083/S-1/AC-5 the engine of a killed verification does not change the verdict of the next one", async () => {
    await withVerifiedRepo(async ({ root }) => {
      // The engine of the first writes while the second runs. The second goes on without it when it was stopped.
      const engine = await verdictEngine(join(root, "..", "engine"), [
        { name: "one", match: S1, after: ["two"], verdict: REFUSE },
        { name: "two", match: S2, verdict: PASS, until: ["one"], patienceMs: 5000 },
      ]);
      const left = await killedGate(root, S1, engine);
      try {
        await fx(["gate", "specs", S2], root, engine.env);
        expect((await engine.calls()).map((call) => call.name)).toEqual(["one", "two"]);
        expect(await lastGate(root, S2)).toEqual({ result: "pass", codes: [] });
      } finally {
        killLeft(left);
      }
    });
  });
});
