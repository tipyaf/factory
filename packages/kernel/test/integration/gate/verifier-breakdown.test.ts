import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requestAsJudged } from "../../../src/gate/notes-items.ts";
import { readGateVerify } from "../../../src/story/config.ts";
import { AGENT_FILES, exists, output, REQUEST, REQUEST_TEXT, withPlannerRepo, type PlannerRepo } from "../../support/planner-repo.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { put } from "../../support/schedule-state.ts";
import { QUESTIONS } from "../../support/screen-question.ts";
import { judges, stepsNamed } from "../../support/spec-correct.ts";
import { fakeClaude, FIXTURES, fx, jsonLines, PROJECT_FILES, REQ, withStoryRepo, type FakeClaude, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot, type RunResult } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const BREAKDOWN = `${REQ}/breakdown.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, breakdown]\n`;
const REASON = "S-2 does not deliver N-2";
const FIRST_NEED = "Double and half a number: unique-scope-text.";
const FIRST_HEADING = "### S-1 — Double and half";

function requestText(scope: readonly string[]): string {
  return [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Arithmetic",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Numbers.",
    "## Scope",
    ...scope,
    "## Stories",
    "- S-1 — Double and half",
    "- S-2 — Square",
    "",
  ].join("\n");
}

const SCOPE: readonly string[] = [`- ${FIRST_NEED}`, "- Square a number."];

const BREAKDOWN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  FIRST_HEADING,
  "Component: kernel",
  "Depends on: none",
  "Needs: N-1",
  "",
  "### S-2 — Square",
  "Component: kernel",
  "Depends on: S-1",
  "Needs: N-2",
  "",
].join("\n");

const CHECKLIST = [
  "format: 1",
  "stage: breakdown",
  "target: REQ-010",
  "items:",
  ...["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`]),
  "",
].join("\n");

function verdict(entries: readonly (readonly [string, string, string?])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, value, reason] of entries) {
    lines.push(`  - id: ${id}`, `    verdict: ${value}`);
    if (reason !== undefined) lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": [...lines, ""].join("\n") } };
}

const PASS = verdict([["stories-sized", "pass"], ["mapping-faithful", "pass"]]);
const REFUSE = verdict([["stories-sized", "pass"], ["mapping-faithful", "refuse", REASON]]);

/** The repository of AC-3: a request with a valid breakdown, its checklist and `gates.verify` listing `specs` and `breakdown`. */
async function prepare(repo: StoryRepo, scope: readonly string[] = SCOPE): Promise<void> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await writeFile(join(repo.root, REQ, "request.md"), requestText(scope));
  await writeFile(join(repo.root, BREAKDOWN), BREAKDOWN_TEXT);
  await writeFile(join(repo.root, REQ, "checklists", "breakdown.yaml"), CHECKLIST);
}

describe("REQ-031/S-3 fx gate breakdown on a request", () => {
  it("REQ-031/S-3/AC-3 the gate of a breakdown runs the verifier and records the run", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "breakdown", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("gate breakdown REQ-010: pass");
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "breakdown", target: "REQ-010", result: "pass" });
      const runId = ((record?.["verifier"] ?? {}) as { run_id?: unknown }).run_id;
      expect(typeof runId).toBe("string");
      const runs = (await jsonLines(repo.root, RUNS)).filter((run) => run["run_id"] === runId);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ agent: "verifier", step: "verify", target: "REQ-010" });
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(FIRST_HEADING);
      expect(prompts[0]).toContain(FIRST_NEED);
      expect(existsSync(join(repo.root, ".fx", "verdict.yaml"))).toBe(false);
    });
  });

  it("REQ-031/S-3/AC-4 a refused item fails the gate on breakdown.md", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "breakdown", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout.split("\n")).toContain(`${BREAKDOWN}:1 VERIFIER_REFUSED mapping-faithful: ${REASON}`);
      expect(result.stdout).toContain("gate breakdown REQ-010: fail");
    });
  });

  it("REQ-031/S-3/AC-4 a breakdown that fails layer 2 never reaches the verifier", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo, [...SCOPE, "- Cube a number."]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "breakdown", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("BREAKDOWN_NEED_UNCOVERED");
      expect(await fake.calls()).toHaveLength(0);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "breakdown", target: "REQ-010", result: "fail" });
      expect(record).not.toHaveProperty("verifier");
    });
  });

  it("REQ-031/S-3/AC-5 the repository verifies breakdowns, a story target is refused, the status shows the stage and an override records it", async () => {
    const verify = readGateVerify(await readFile(join(repoRoot, ".factory", "project.yaml"), "utf8"));
    expect(verify).toContain("specs");
    expect(verify).toContain("architecture");
    expect(verify).toContain("breakdown");
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const gate = await fx(["gate", "breakdown", "REQ-010"], repo.root, fake.env);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);
      const story = await fx(["gate", "breakdown", "REQ-010/S-1"], repo.root, fake.env);
      expect(story.code).toBe(2);
      expect(story.stdout + story.stderr).toContain("stage breakdown gates a request, not a story");
      const status = await fx(["gate", "status", "REQ-010"], repo.root);
      expect(status.stdout).toMatch(/^breakdown: pass/m);
      const before = (await jsonLines(repo.root, OVERRIDES)).length;
      const override = await fx(["gate", "override", "breakdown", "REQ-010", "--reason", "breakdown reviewed by hand", "--cause", "spec"], repo.root);
      expect(override.code, override.stdout + override.stderr).toBe(0);
      expect(override.stdout).toContain("gate breakdown REQ-010: overridden by");
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(overrides).toHaveLength(before + 1);
      expect(overrides.at(-1)).toMatchObject({ stage: "breakdown", target: "REQ-010" });
    });
  });
});

const NEED_REASON = "it does not say who waits";
const NEED_REFUSED = judges(["need-described"], "need-described", NEED_REASON);
const PLANNER: FakeRun = { write: AGENT_FILES };
const ASK = ["--ask"];

/** The repository of REQ-010 with a Need and no breakdown yet, whose verifier judges the breakdown. */
function withNeedRepo(fn: (repo: PlannerRepo) => Promise<void>): Promise<void> {
  return withPlannerRepo(async (repo) => {
    await put(repo.root, ".factory/project.yaml", VERIFY);
    await fn(repo);
  });
}

function breakdown(root: string, fake: FakeClaude, args: readonly string[] = []): Promise<RunResult> {
  return fx(["spec", "breakdown", "REQ-010", ...args], root, fake.env);
}

/** `count` runs of the verifier were paid for the request, no planner run, and no breakdown was written. */
async function expectOnlyVerifier(root: string, count: number): Promise<void> {
  const runs = (await jsonLines(root, RUNS)).map((run) => [run["step"], run["agent"], run["target"]]);
  expect(runs).toEqual(Array.from({ length: count }, () => ["verify", "verifier", "REQ-010"]));
  expect(await exists(join(root, BREAKDOWN))).toBe(false);
}

describe("REQ-076/S-5 fx spec breakdown judges the Need before the planner", () => {
  it("REQ-076/S-5/AC-1 a refused Need is one question and one verifier run, however often the command runs", async () => {
    await withNeedRepo(async ({ parent, root }) => {
      const fake = await fakeClaude(join(parent, "fake"), [NEED_REFUSED, PLANNER]);
      for (const time of ["first", "second"]) {
        const result = await breakdown(root, fake, ASK);
        expect(result.code, `${time}: ${output(result)}`).toBe(0);
      }

      const [asked, ...others] = await jsonLines(root, QUESTIONS);
      expect(others).toEqual([]);
      expect(asked).toMatchObject({ record: "question", target: "REQ-010", agent: "kernel", topic: "need" });
      expect(asked?.["question"]).toContain(NEED_REASON);
      expect(asked?.["recommended"]).toMatch(/word for word/);

      await expectOnlyVerifier(root, 1);
      const [prompt = ""] = await fake.prompts();
      expect(prompt).toContain(requestAsJudged(REQUEST_TEXT, { written: false, lines: [] }).trim());
      expect(prompt).toContain("Numbers.");
      expect(prompt).toContain((repoTemplates()["rule-need-described"] ?? "").trim());
      const judged = await stepsNamed(root, "need_judged");
      expect(judged).toHaveLength(1);
      expect(judged[0]).toMatchObject({ target: "REQ-010", result: "fail", run_id: (await jsonLines(root, RUNS))[0]?.["run_id"] });
      expect(judged[0]?.["need"]).toMatch(/\S/);

      // The Need changes while its question is open: the reason of the new refusal is asked too.
      await put(root, REQUEST, REQUEST_TEXT.replace("Numbers.\n", "Ada waits for numbers.\n"));
      const reason = "it does not say how long";
      const changed = await breakdown(root, await fakeClaude(join(parent, "fake-changed"), [judges(["need-described"], "need-described", reason)]), ASK);
      expect(changed.code, output(changed)).toBe(0);
      await expectOnlyVerifier(root, 2);
      const questions = (await jsonLines(root, QUESTIONS)).map((record) => String(record["question"]));
      expect(questions.filter((question) => question.includes(reason)), questions.join("\n")).toHaveLength(1);
    });
  });

  it("REQ-076/S-5/AC-1 no verdict is judged three times, then asked, and the answer judges again and leaves the Need as it is", async () => {
    await withNeedRepo(async ({ parent, root }) => {
      const result = await breakdown(root, await fakeClaude(join(parent, "fake"), [{}]), ASK);

      expect(result.code, output(result)).toBe(0);
      await expectOnlyVerifier(root, 3);
      const [asked, ...others] = await jsonLines(root, QUESTIONS);
      expect(others).toEqual([]);
      expect(asked).toMatchObject({ record: "question", target: "REQ-010", agent: "kernel", topic: "correction" });
      expect(await stepsNamed(root, "need_judged")).toEqual([]);

      const answered = await fx(["question", "answer", String(asked?.["id"]), "--text", "The verifier is repaired."], root, { FX_ACTOR: "" });
      expect(answered.code, output(answered)).toBe(0);
      expect(await readFile(join(root, REQ, "request.md"), "utf8")).toBe(REQUEST_TEXT);
      const again = await breakdown(root, await fakeClaude(join(parent, "fake-repaired"), [NEED_REFUSED]), ASK);
      expect(again.code, output(again)).toBe(0);
      await expectOnlyVerifier(root, 4);
      expect((await stepsNamed(root, "need_judged")).map((record) => record["result"])).toEqual(["fail"]);
    });
  });

  it("REQ-076/S-5/AC-1 a refusal with no --ask is a problem, kept too, and a usage limit is a pause, never a question", async () => {
    await withNeedRepo(async ({ parent, root }) => {
      const fake = await fakeClaude(join(parent, "fake"), [NEED_REFUSED, PLANNER]);
      for (const time of ["first", "second"]) {
        const result = await breakdown(root, fake);
        expect(result.code, `${time}: ${output(result)}`).toBe(1);
        expect(output(result), time).toContain(`VERIFIER_REFUSED need-described: ${NEED_REASON}`);
      }
      await expectOnlyVerifier(root, 1);
      expect(await jsonLines(root, QUESTIONS)).toEqual([]);
    });
    await withNeedRepo(async ({ parent, root }) => {
      const limit: FakeRun = { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 };
      const result = await breakdown(root, await fakeClaude(join(parent, "fake"), [limit]), ASK);
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("USAGE_LIMIT");
      await expectOnlyVerifier(root, 1);
      expect((await stepsNamed(root, "paused")).map((record) => record["target"])).toEqual(["REQ-010"]);
      expect(await stepsNamed(root, "need_judged")).toEqual([]);
      expect(await jsonLines(root, QUESTIONS)).toEqual([]);
    });
    await withNeedRepo(async ({ parent, root }) => {
      // The person saves another Need while the verifier judges the first one.
      const words = "Words that a person typed while the verifier ran.";
      const edited = REQUEST_TEXT.replace("Numbers.\n", `${words}\n`);
      const passes = judges(["need-described"]);
      const fake = await fakeClaude(join(parent, "fake"), [{ write: { ...passes.write, [REQUEST]: edited } }, passes, PLANNER, PASS]);
      await breakdown(root, fake);
      expect(await readFile(join(root, REQUEST), "utf8")).toBe(edited);
      const prompts = await fake.prompts();
      expect(prompts[0]).toMatch(/^Judge the Need/);
      const planner = prompts.findIndex((prompt) => prompt.startsWith("Write the breakdown") && prompt.includes(words));
      const judged = prompts.slice(0, Math.max(planner, 0)).some((prompt) => prompt.startsWith("Judge the Need") && prompt.includes(words));
      expect(planner === -1 || judged, "the planner was paid on a Need that no verifier judged").toBe(true);
    });
  });
});
