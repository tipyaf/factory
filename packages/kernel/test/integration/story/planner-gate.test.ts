import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, STEPS, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  BREAKDOWN,
  branches,
  CHECKLIST,
  DARWIN,
  expectPlatformRefusal,
  output,
  PLATFORM_MESSAGE,
  recordedProblems,
  REQUEST,
  withPlannerRepo,
  type PlannerRepo,
} from "../../support/planner-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, architecture, breakdown]\n`;
const PATHS = Object.keys(AGENT_FILES);
const FIX_LINE = 'fix the files, then run fx spec amend REQ-010 --reason "<text>"';
const USAGE = "fx spec breakdown <REQ-nnn> [--no-gate]";
const REFUSAL_REASON = "S-2 does not deliver N-2";

function verdict(items: readonly (readonly [string, string])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, reason] of items) {
    lines.push(`  - id: ${id}`, reason === "" ? "    verdict: pass" : "    verdict: refuse");
    if (reason !== "") lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": `${lines.join("\n")}\n` } };
}

const NEED_PASS = verdict([["need-described", ""]]);
const PLANNER: FakeRun = { write: AGENT_FILES };
const BREAKDOWN_PASS = verdict([["stories-sized", ""], ["mapping-faithful", ""]]);
const BREAKDOWN_REFUSE = verdict([["stories-sized", ""], ["mapping-faithful", REFUSAL_REASON]]);

/** The repository of AC-2: S-4's repository with `gates.verify` listing the three stages, committed, and a fake playing `runs`. */
async function prepare(repo: PlannerRepo, runs: readonly FakeRun[]): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await git(["add", ".factory/project.yaml"], repo.root);
  await git(["commit", "-q", "-m", "verify specs, architecture and breakdown"], repo.root);
  return fakeClaude(join(repo.parent, "fake"), runs);
}

function stepRecords(root: string, step: string): Promise<Record<string, unknown>[]> {
  return jsonLines(root, STEPS).then((records) => records.filter((record) => record["step"] === step));
}

function lineIndex(text: string, wanted: string): number {
  return text.split("\n").findIndex((line) => line.includes(wanted));
}

function lastLine(text: string): string {
  return text.split("\n").filter((line) => line.trim() !== "").at(-1) ?? "";
}

/** Off macOS: S-4's refusal, and no gate, no amendment and no `breakdown_gated` record. */
async function expectRefusedWithoutGate(repo: PlannerRepo, result: RunResult, fake: FakeClaude): Promise<void> {
  await expectPlatformRefusal(repo, result, fake, 1);
  expect(output(result)).not.toContain("gate breakdown");
  expect(await jsonLines(repo.root, GATES)).toEqual([]);
  expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
  expect(await stepRecords(repo.root, "breakdown_gated")).toEqual([]);
}

/** The files are in the main checkout and untracked there. */
async function expectUntracked(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) expect((await lstat(join(root, path))).isFile(), path).toBe(true);
  const status = (await git(["status", "--porcelain", "--untracked-files=all"], root)).split("\n");
  for (const path of paths) expect(status, path).toContain(`?? ${path}`);
}

describe("REQ-031/S-5 fx spec breakdown gates what it wrote", () => {
  it("REQ-031/S-5/AC-2 the planner's breakdown is gated and committed on the integration branch", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await prepare(repo, [NEED_PASS, PLANNER, BREAKDOWN_PASS]);
      const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).not.toContain("next:");
      const order = ["spec breakdown REQ-010: breakdown written, 2 stories", "gate breakdown REQ-010: pass", "amended REQ-010: 3 files, re-gated breakdown"].map(
        (text) => lineIndex(printed, text),
      );
      expect(order.every((index) => index >= 0), printed).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(await fake.prompts()).toHaveLength(3);

      expect(await git(["rev-list", "--count", `main..${BRANCH}`], repo.root)).toBe("1");
      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const committed = (await git(["show", "--name-only", "--format=", BRANCH], repo.root)).split("\n");
      for (const path of [REQUEST, ...PATHS, GATES, AMENDMENTS, STEPS]) expect(committed, path).toContain(path);
      const committedSteps = await git(["show", `${BRANCH}:${STEPS}`], repo.root);
      expect(committedSteps).toContain("breakdown_written");
      expect(committedSteps).not.toContain("breakdown_gated");
      await expectUntracked(repo.root, [REQUEST, ...PATHS]);

      const gates = await jsonLines(repo.root, GATES);
      expect(gates.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["breakdown", "REQ-010", "pass"]]);
      const amendments = await jsonLines(repo.root, AMENDMENTS);
      expect(amendments).toHaveLength(1);
      expect(amendments[0]?.["target"]).toBe("REQ-010");
      expect(amendments[0]?.["regated"]).toEqual([]);
      expect(amendments[0]?.["breakdown"]).toBe(true);
      expect(amendments[0]?.["reason"]).toBe("breakdown written by the planner");
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "breakdown_written" || record["step"] === "breakdown_gated");
      expect(steps.map((record) => [record["step"], record["result"]])).toEqual([
        ["breakdown_written", "pass"],
        ["breakdown_gated", "pass"],
      ]);
      expect(steps[1]?.["target"]).toBe("REQ-010");
      expect(steps[1]).not.toHaveProperty("problems");
    });
  }, 300_000);

  it("REQ-031/S-5/AC-3 a refused breakdown stays in the main checkout, uncommitted, and says what to do", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await prepare(repo, [NEED_PASS, PLANNER, BREAKDOWN_REFUSE]);
      const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed.split("\n")).toContain(`${BREAKDOWN}:1 VERIFIER_REFUSED mapping-faithful: ${REFUSAL_REASON}`);
      expect(printed).toContain("gate breakdown REQ-010: fail");
      expect([lastLine(result.stdout), lastLine(result.stderr)], printed).toContain(FIX_LINE);

      await expectUntracked(repo.root, [BREAKDOWN, CHECKLIST]);
      expect(await branches(repo.root)).not.toContain(BRANCH);
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      const gates = await jsonLines(repo.root, GATES);
      expect(gates.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["breakdown", "REQ-010", "fail"]]);

      const gated = await stepRecords(repo.root, "breakdown_gated");
      expect(gated).toHaveLength(1);
      expect(gated[0]?.["target"]).toBe("REQ-010");
      expect(gated[0]?.["result"]).toBe("fail");
      const refused = recordedProblems(gated[0] ?? {}).find((problem) => problem.code === "VERIFIER_REFUSED");
      expect(refused?.path).toBe(BREAKDOWN);
      expect(refused?.line).toBe(1);
      expect(refused?.message).toContain(REFUSAL_REASON);
    });
  }, 300_000);

  it("REQ-031/S-5/AC-3 --no-gate stops after the copy: no verifier, no gate, no breakdown_gated record", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await prepare(repo, [PLANNER, BREAKDOWN_PASS]);
      const result = await fx(["spec", "breakdown", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).toContain("spec breakdown REQ-010: breakdown written, 2 stories");
      expect(printed).toContain('next: fx spec amend REQ-010 --reason "');
      expect(printed).not.toContain("gate breakdown");
      expect(await fake.prompts()).toHaveLength(1);
      expect(await jsonLines(repo.root, GATES)).toEqual([]);
      expect(await stepRecords(repo.root, "breakdown_gated")).toEqual([]);
      expect(await branches(repo.root)).not.toContain(BRANCH);
      await expectUntracked(repo.root, [BREAKDOWN, CHECKLIST]);
    });
  }, 300_000);

  it("REQ-031/S-5/AC-5 a missing or malformed request, an extra argument and --no-gate after --json are wrong usage", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [PLANNER]);
      const commands = [
        ["spec", "breakdown"],
        ["spec", "breakdown", "REQ-nnn"],
        ["spec", "breakdown", "REQ-010", "extra"],
        ["spec", "breakdown", "REQ-010", "--json", "--no-gate"],
      ];
      for (const args of commands) {
        const result = await fx(args, repo.root, fake.env);
        expect(result.code, `${args.join(" ")}\n${output(result)}`).toBe(2);
        expect(result.stderr, args.join(" ")).toContain(USAGE);
      }
      expect(await fake.calls()).toEqual([]);
      expect(await jsonLines(repo.root, STEPS)).toEqual([]);
    });
  }, 120_000);

  it("REQ-031/S-5/AC-5 --no-gate --json on a failed run prints one document with no written file and no gate", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [PLANNER]);
      const result = await fx(["spec", "breakdown", "REQ-010", "--no-gate", "--json"], repo.root, fake.env);
      expect(result.code, output(result)).toBe(1);
      const document = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(Object.keys(document).sort()).toEqual(["gates", "problems", "request", "written"]);
      expect(document["request"]).toBe("REQ-010");
      expect(document["written"]).toEqual([]);
      expect(document["gates"]).toEqual([]);
      const problems = JSON.stringify(document["problems"]);
      if (!DARWIN) {
        expect(problems).toContain("BREAKDOWN_WRITE_COPY_UNSAFE");
        expect(problems).toContain(PLATFORM_MESSAGE);
        return;
      }
      expect(problems).toContain("BREAKDOWN_WRITE_REQUEST_MISSING");
    }, null);
  }, 120_000);
});
