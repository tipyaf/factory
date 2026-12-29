import { lstat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, STEPS, type FakeClaude, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  branches,
  DARWIN,
  expectPlatformRefusal,
  output,
  recordedProblems,
  withSpecRepo,
  type SpecRepo,
} from "../../support/spec-write-repo.ts";
import { rewords, S2 } from "../../support/spec-correct.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs]\n`;
const PATHS = Object.keys(AGENT_FILES);
const FIX_LINE = 'fix the files, then run fx spec amend REQ-010 --reason "<text>"';
const REFUSAL_REASON = "AC-1 cannot be checked";

function verdict(items: readonly (readonly [string, string])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, reason] of items) {
    lines.push(`  - id: ${id}`, reason === "" ? "    verdict: pass" : "    verdict: refuse");
    if (reason !== "") lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": `${lines.join("\n")}\n` } };
}

const WRITER: FakeRun = { write: AGENT_FILES };
const STORY_PASS = verdict([["behaviour-described", ""], ["ac-verifiable", ""]]);
const STORY_REFUSE = verdict([["behaviour-described", ""], ["ac-verifiable", REFUSAL_REASON]]);
/** The correction rounds of a refused S-2 (REQ-076/S-3): each changes S-2 only, and the verifier refuses it again. */
const ROUNDS: readonly FakeRun[] = ["It rounds up.", "It rounds down."].flatMap((sentence) => [rewords(S2, sentence), STORY_REFUSE]);
const REQUEST_PASS = verdict([["need-described", ""], ["scope-covered", ""]]);

/** The repository of AC-1: S-5's repository with `gates.verify` listing `specs`, committed, and a fake playing `runs`. */
async function prepare(repo: SpecRepo, runs: readonly FakeRun[]): Promise<FakeClaude> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await git(["add", ".factory/project.yaml"], repo.root);
  await git(["commit", "-q", "-m", "verify specs"], repo.root);
  return fakeClaude(join(repo.parent, "fake"), runs);
}

function stepRecords(root: string, step: string): Promise<Record<string, unknown>[]> {
  return jsonLines(root, STEPS).then((records) => records.filter((record) => record["step"] === step));
}

function lineIndex(text: string, wanted: string): number {
  return text.split("\n").findIndex((line) => line.includes(wanted));
}

/** Off macOS: S-5's refusal, and no gate, no verifier run and no `spec_gated` record. */
async function expectRefusedWithoutGate(repo: SpecRepo, result: RunResult, fake: FakeClaude): Promise<void> {
  await expectPlatformRefusal(repo, result, fake, 1);
  expect(output(result)).not.toContain("gate specs");
  expect(await jsonLines(repo.root, GATES)).toEqual([]);
  expect(await jsonLines(repo.root, RUNS)).toEqual([]);
  expect(await stepRecords(repo.root, "spec_gated")).toEqual([]);
  expect((await jsonLines(repo.root, STEPS)).map((record) => record["step"])).toEqual(["spec_written"]);
}

async function expectFilesInMainCheckout(root: string): Promise<void> {
  for (const path of PATHS) expect((await lstat(join(root, path))).isFile(), path).toBe(true);
}

async function expectUncommitted(root: string): Promise<void> {
  const status = (await git(["status", "--porcelain", "--untracked-files=all"], root)).split("\n");
  for (const path of PATHS) {
    expect(status.some((line) => /^(\?\?| M|A |AM) /.test(line) && line.endsWith(path)), `${path} in\n${status.join("\n")}`).toBe(true);
  }
}

describe("REQ-028/S-6 fx spec write gates what it wrote", () => {
  it("REQ-028/S-6/AC-1 a written request is gated, stories first, and committed on the integration branch", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_PASS, REQUEST_PASS]);
      const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).not.toContain("next:");
      const order = [
        "spec write REQ-010: 2 stories written",
        "gate specs REQ-010/S-1: pass",
        "gate specs REQ-010/S-2: pass",
        "gate specs REQ-010: pass",
      ].map((text) => lineIndex(printed, text));
      expect(order.every((index) => index >= 0), printed).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(printed).toContain("amended REQ-010: 6 files, re-gated REQ-010/S-1, REQ-010/S-2, REQ-010");

      const gates = await jsonLines(repo.root, GATES);
      expect(gates.map((record) => [record["target"], record["result"]])).toEqual([
        ["REQ-010/S-1", "pass"],
        ["REQ-010/S-2", "pass"],
        ["REQ-010", "pass"],
      ]);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "spec_written" || record["step"] === "spec_gated");
      expect(steps.map((record) => record["step"])).toEqual(["spec_written", "spec_gated"]);
      const gated = steps[1] ?? {};
      expect(gated["target"]).toBe("REQ-010");
      expect(gated["result"]).toBe("pass");
      expect(gated).not.toHaveProperty("problems");
      const status = await fx(["gate", "status", "REQ-010"], repo.root);
      expect(status.stdout, output(status)).toMatch(/^specs: pass /m);

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const committed = (await git(["show", "--name-only", "--format=", BRANCH], repo.root)).split("\n");
      for (const path of [...PATHS, GATES, AMENDMENTS, STEPS]) expect(committed, path).toContain(path);
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["target"]).toBe("REQ-010");
      expect(amendment["reason"]).toBe("specs written by the spec writer");
    });
  }, 300_000);

  it("REQ-028/S-6/AC-1 the amended line counts the amendment's files, not the copied ones", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_PASS, REQUEST_PASS]);
      await writeFile(join(repo.root, ".factory/requests/REQ-010/notes.md"), "human notes\n");
      const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      const files = ((await jsonLines(repo.root, AMENDMENTS)).at(-1)?.["files"] ?? []) as string[];
      expect(files).toContain(".factory/requests/REQ-010/notes.md");
      expect(printed, JSON.stringify(files)).toContain(`amended REQ-010: ${String(files.length)} files, re-gated`);
    });
  }, 300_000);

  it("REQ-028/S-6/AC-2 --no-gate stops after the copy: no gate, no record, no branch", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_PASS, REQUEST_PASS]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(0);
      expect(printed).toContain("spec write REQ-010: 2 stories written");
      expect(printed).toContain('next: fx spec amend REQ-010 --reason "');
      expect(printed).not.toContain("gate specs");
      expect(await fake.prompts()).toHaveLength(1);
      expect(await jsonLines(repo.root, GATES)).toEqual([]);
      expect((await jsonLines(repo.root, RUNS)).filter((run) => run["step"] === "verify")).toEqual([]);
      expect(await stepRecords(repo.root, "spec_gated")).toEqual([]);
      expect(await branches(repo.root)).not.toContain(BRANCH);
      await expectFilesInMainCheckout(repo.root);
      await expectUncommitted(repo.root);
    });
  }, 300_000);

  it("REQ-028/S-6/AC-2 fx spec write with no argument is wrong usage naming --no-gate", async () => {
    await withSpecRepo(async (repo) => {
      const result = await fx(["spec", "write"], repo.root);
      expect(result.code, output(result)).toBe(2);
      expect(result.stderr).toContain("fx spec write <REQ-nnn> [--no-gate]");
    });
  }, 120_000);

  it("REQ-028/S-6/AC-3 a failing story gate leaves the files uncommitted and says what to do", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_REFUSE, ...ROUNDS]);
      const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedWithoutGate(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      const s1 = lineIndex(printed, "gate specs REQ-010/S-1: pass");
      const s2 = lineIndex(printed, "gate specs REQ-010/S-2: fail");
      expect(s1, printed).toBeGreaterThanOrEqual(0);
      expect(s1).toBeLessThan(s2);
      expect(printed).toContain("VERIFIER_REFUSED");
      expect(printed).toContain(FIX_LINE);
      expect(printed).not.toContain("gate specs REQ-010:");
      expect(await branches(repo.root)).not.toContain(BRANCH);
      await expectFilesInMainCheckout(repo.root);
      await expectUncommitted(repo.root);

      const gates = await jsonLines(repo.root, GATES);
      const storyGates = gates.filter((record) => record["target"] === "REQ-010/S-2");
      expect(storyGates.map((record) => record["result"])).toEqual(["fail", "fail", "fail"]);
      const others = gates.filter((record) => record["target"] !== "REQ-010/S-2");
      expect(new Set(others.map((record) => `${String(record["target"])} ${String(record["result"])}`))).toEqual(new Set(["REQ-010/S-1 pass"]));
      // S-1 did not change: it is judged once.
      const judged = (await jsonLines(repo.root, RUNS)).filter((run) => run["step"] === "verify").map((run) => run["target"]);
      expect(judged).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-2", "REQ-010/S-2"]);
      const gated = await stepRecords(repo.root, "spec_gated");
      expect(gated.map((record) => [record["target"], record["result"]])).toEqual([1, 2, 3].map(() => ["REQ-010", "fail"]));
      const problems = recordedProblems(gated.at(-1) ?? {});
      const refused = problems.find((problem) => problem.code === "VERIFIER_REFUSED");
      expect(refused?.message, JSON.stringify(problems)).toContain(REFUSAL_REASON);
    });
  }, 300_000);

  it("REQ-028/S-6/AC-4 --json prints the request, the written paths, one entry per gate and no problem", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_PASS, REQUEST_PASS]);
      const result = await fx(["spec", "write", "REQ-010", "--json"], repo.root, fake.env);
      const document = expectDocument(result);
      if (!DARWIN) return;
      const gates = document["gates"] as Record<string, unknown>[];
      expect(gates.map((gate) => [gate["target"], gate["result"]])).toEqual([
        ["REQ-010/S-1", "pass"],
        ["REQ-010/S-2", "pass"],
        ["REQ-010", "pass"],
      ]);
      for (const gate of gates) expect(Object.keys(gate).sort()).toEqual(["problems", "result", "target"]);
    });
  }, 300_000);

  it("REQ-028/S-6/AC-4 --no-gate --json prints the same document with no gate", async () => {
    await withSpecRepo(async (repo) => {
      const fake = await prepare(repo, [WRITER, STORY_PASS, STORY_PASS, REQUEST_PASS]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate", "--json"], repo.root, fake.env);
      const document = expectDocument(result);
      expect(document["gates"]).toEqual([]);
      expect(await jsonLines(repo.root, GATES)).toEqual([]);
    });
  }, 300_000);
});

/** One JSON document of `fx spec write`: S-5's refusal off macOS, six written paths and no problem on it. */
function expectDocument(result: RunResult): Record<string, unknown> {
  expect(result.code, output(result)).toBe(DARWIN ? 0 : 1);
  const document = JSON.parse(result.stdout) as Record<string, unknown>;
  expect(Object.keys(document).sort()).toEqual(["gates", "problems", "request", "written"]);
  expect(document["request"]).toBe("REQ-010");
  if (!DARWIN) {
    expect(document["written"]).toEqual([]);
    expect(document["gates"]).toEqual([]);
    expect(JSON.stringify(document["problems"])).toContain("SPEC_WRITE_COPY_UNSAFE");
    return document;
  }
  expect([...(document["written"] as string[])].sort()).toEqual([...PATHS].sort());
  expect(document["problems"]).toEqual([]);
  return document;
}
