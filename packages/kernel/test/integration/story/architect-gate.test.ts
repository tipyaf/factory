import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, STEPS, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  branches,
  CHECKLIST,
  DARWIN,
  expectPlatformRefusal,
  output,
  PLAN,
  PLATFORM_MESSAGE,
  PROPOSAL,
  recordedProblems,
  REQUEST,
  withArchitectRepo,
  type ArchitectRepo,
} from "../../support/architect-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, architecture]\n`;
const PATHS = Object.keys(AGENT_FILES);
const FIX_LINE = 'fix the files, then run fx spec amend REQ-010 --reason "<text>"';
const USAGE = "fx spec architect <REQ-nnn> [--no-gate]";
const REFUSAL_REASON = "Scope item 2 has no story";

function verdict(items: readonly (readonly [string, string])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, reason] of items) {
    lines.push(`  - id: ${id}`, reason === "" ? "    verdict: pass" : "    verdict: refuse");
    if (reason !== "") lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": `${lines.join("\n")}\n` } };
}

const ARCHITECT: FakeRun = { write: AGENT_FILES };
const PLAN_PASS = verdict([["stories-mapped", ""], ["interfaces-defined", ""]]);
const PLAN_REFUSE = verdict([["stories-mapped", REFUSAL_REASON], ["interfaces-defined", ""]]);

/** The repository of AC-2: S-5's repository with `gates.verify` listing both stages, committed, and a fake playing `runs`. */
async function prepare(repo: ArchitectRepo, runs: readonly FakeRun[]): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await git(["add", ".factory/project.yaml"], repo.root);
  await git(["commit", "-q", "-m", "verify specs and architecture"], repo.root);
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

/** Off macOS: S-5's refusal, and no gate, no amendment and no `architect_gated` record. */
async function expectRefusedWithoutGate(repo: ArchitectRepo, result: RunResult, fake: FakeClaude): Promise<void> {
  await expectPlatformRefusal(repo, result, fake, 1);
  expect(output(result)).not.toContain("gate architecture");
  expect(await jsonLines(repo.root, GATES)).toEqual([]);
  expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
  expect(await stepRecords(repo.root, "architect_gated")).toEqual([]);
}

/** The three files of the architect are in the main checkout and untracked there. */
async function expectUntracked(root: string, paths: readonly string[]): Promise<void> {
  for (const path of paths) expect((await lstat(join(root, path))).isFile(), path).toBe(true);
  const status = (await git(["status", "--porcelain", "--untracked-files=all"], root)).split("\n");
  for (const path of paths) expect(status, path).toContain(`?? ${path}`);
}

describe("REQ-030/S-6 fx spec architect gates what it wrote", () => {
  it("REQ-030/S-6/AC-2 the architect's plan is gated and committed on the integration branch", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await prepare(repo, [ARCHITECT, PLAN_PASS]);
      const result = await fx(["spec", "architect", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).not.toContain("next:");
      const order = ["spec architect REQ-010: plan written, 1 proposals", "gate architecture REQ-010: pass", "amended REQ-010: 4 files, re-gated architecture"].map(
        (text) => lineIndex(printed, text),
      );
      expect(order.every((index) => index >= 0), printed).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(await fake.prompts()).toHaveLength(2);

      expect(await git(["rev-list", "--count", `main..${BRANCH}`], repo.root)).toBe("1");
      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const committed = (await git(["show", "--name-only", "--format=", BRANCH], repo.root)).split("\n");
      for (const path of [REQUEST, ...PATHS, GATES, AMENDMENTS, STEPS]) expect(committed, path).toContain(path);
      const committedSteps = await git(["show", `${BRANCH}:${STEPS}`], repo.root);
      expect(committedSteps).toContain("architect_written");
      expect(committedSteps).not.toContain("architect_gated");
      await expectUntracked(repo.root, [REQUEST, ...PATHS]);

      const gates = await jsonLines(repo.root, GATES);
      expect(gates.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["architecture", "REQ-010", "pass"]]);
      const amendments = await jsonLines(repo.root, AMENDMENTS);
      expect(amendments).toHaveLength(1);
      expect(amendments[0]?.["target"]).toBe("REQ-010");
      expect(amendments[0]?.["regated"]).toEqual([]);
      expect(amendments[0]?.["architecture"]).toBe(true);
      expect(amendments[0]?.["reason"]).toBe("plan written by the architect");
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "architect_written" || record["step"] === "architect_gated");
      expect(steps.map((record) => [record["step"], record["result"]])).toEqual([
        ["architect_written", "pass"],
        ["architect_gated", "pass"],
      ]);
      expect(steps[1]?.["target"]).toBe("REQ-010");
      expect(steps[1]).not.toHaveProperty("problems");
    });
  }, 300_000);

  it("REQ-030/S-6/AC-3 a refused plan stays in the main checkout, uncommitted, and says what to do", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await prepare(repo, [ARCHITECT, PLAN_REFUSE]);
      const result = await fx(["spec", "architect", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed.split("\n")).toContain(`${PLAN}:1 VERIFIER_REFUSED stories-mapped: ${REFUSAL_REASON}`);
      expect(printed).toContain("gate architecture REQ-010: fail");
      expect([lastLine(result.stdout), lastLine(result.stderr)], printed).toContain(FIX_LINE);

      await expectUntracked(repo.root, [PLAN, PROPOSAL, CHECKLIST]);
      expect(await branches(repo.root)).not.toContain(BRANCH);
      expect(await jsonLines(repo.root, AMENDMENTS)).toEqual([]);
      const gates = await jsonLines(repo.root, GATES);
      expect(gates.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["architecture", "REQ-010", "fail"]]);

      const gated = await stepRecords(repo.root, "architect_gated");
      expect(gated).toHaveLength(1);
      expect(gated[0]?.["target"]).toBe("REQ-010");
      expect(gated[0]?.["result"]).toBe("fail");
      const refused = recordedProblems(gated[0] ?? {}).find((problem) => problem.code === "VERIFIER_REFUSED");
      expect(refused?.path).toBe(PLAN);
      expect(refused?.line).toBe(1);
      expect(refused?.message).toContain(REFUSAL_REASON);
    });
  }, 300_000);

  it("REQ-030/S-6/AC-3 --no-gate stops after the copy: no verifier, no gate, no architect_gated record", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await prepare(repo, [ARCHITECT, PLAN_PASS]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).toContain("spec architect REQ-010: plan written, 1 proposals");
      expect(printed).toContain('next: fx spec amend REQ-010 --reason "');
      expect(printed).not.toContain("gate architecture");
      expect(await fake.prompts()).toHaveLength(1);
      expect(await jsonLines(repo.root, GATES)).toEqual([]);
      expect(await stepRecords(repo.root, "architect_gated")).toEqual([]);
      expect(await branches(repo.root)).not.toContain(BRANCH);
      await expectUntracked(repo.root, [PLAN, PROPOSAL, CHECKLIST]);
    });
  }, 300_000);

  it("REQ-030/S-6/AC-5 a missing or malformed request, an extra argument and --no-gate after --json are wrong usage", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [ARCHITECT]);
      const commands = [
        ["spec", "architect"],
        ["spec", "architect", "REQ-nnn"],
        ["spec", "architect", "REQ-010", "extra"],
        ["spec", "architect", "REQ-010", "--json", "--no-gate"],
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

  it("REQ-030/S-6/AC-5 --no-gate --json on a failed run prints one document with no written file and no gate", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [ARCHITECT]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate", "--json"], repo.root, fake.env);
      expect(result.code, output(result)).toBe(1);
      const document = JSON.parse(result.stdout) as Record<string, unknown>;
      expect(Object.keys(document).sort()).toEqual(["gates", "problems", "request", "written"]);
      expect(document["request"]).toBe("REQ-010");
      expect(document["written"]).toEqual([]);
      expect(document["gates"]).toEqual([]);
      const problems = JSON.stringify(document["problems"]);
      if (!DARWIN) {
        expect(problems).toContain("ARCH_WRITE_COPY_UNSAFE");
        expect(problems).toContain(PLATFORM_MESSAGE);
        return;
      }
      expect(problems).toContain("ARCH_WRITE_REQUEST_MISSING");
    }, null);
  }, 120_000);
});
