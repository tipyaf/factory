import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, REQ, STORY, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const AMENDMENTS = ".factory/state/amendments.jsonl";
const BRANCH = "fx/REQ-010/integration";
const REQUEST_FILE = `${REQ}/request.md`;
const PLAN = `${REQ}/architecture.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, architecture]\n`;
const REASON = "Scope reworded after review";
const SCOPE = "- Double and half.";
const REQUEST_ITEMS = ["need-described", "scope-covered", "stories-gated", "rules-listed"];
const PLAN_ITEMS: Readonly<Record<string, string>> = {
  "stories-mapped": "stories",
  "interfaces-defined": "interfaces",
  "files-predicted": "stories",
  "choices-cited": "decisions",
};

/** A plan whose stories match S-1 and S-2 of the repository: component, `depends_on` and predicted files. */
const PLAN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a math module.",
  "",
  "## Interfaces",
  "- `double` — (n: number) => number",
  "- `square` — (n: number) => number",
  "",
  "## Data changes",
  "None.",
  "",
  "## Stories",
  "### S-1 — Double and half",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: double",
  "Predicted files:",
  "- packages/kernel/src/math.ts",
  "",
  "### S-2 — Square",
  "Component: kernel",
  "Depends on: S-1",
  "Interfaces: square",
  "Predicted files:",
  "- packages/kernel/src/square.ts",
  "",
  "## Decisions",
  "- D-1 — One pure function per operation (cites: TST-001, P-1)",
  "",
  "## Risks",
  "None.",
  "",
].join("\n");

const PROPOSAL = [
  "---",
  "format: 1",
  "id: P-1",
  "title: One function per operation",
  "---",
  "## Context",
  "The numbers need operations.",
  "",
  "## Decision",
  "Each operation is one pure function.",
  "",
  "## Consequences",
  "Each is tested alone.",
  "",
].join("\n");

const PLAN_CHECKLIST = [
  "format: 1",
  "stage: architecture",
  "target: REQ-010",
  "items:",
  ...Object.entries(PLAN_ITEMS).flatMap(([id, heading]) => [`  - id: ${id}`, "    state: covered", `    anchor: ${PLAN}#${heading}`]),
  "",
].join("\n");

const REQUEST_CHECKLIST = [
  "format: 1",
  "stage: specs",
  "target: REQ-010",
  "items:",
  ...REQUEST_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQUEST_FILE}#stories`]),
  "",
].join("\n");

function verdict(items: readonly (readonly [string, string])[]): FakeRun {
  const lines = ["format: 1", "items:"];
  for (const [id, reason] of items) {
    lines.push(`  - id: ${id}`, reason === "" ? "    verdict: pass" : "    verdict: refuse");
    if (reason !== "") lines.push(`    reason: ${reason}`);
  }
  return { write: { ".fx/verdict.yaml": `${lines.join("\n")}\n` } };
}

const PLAN_PASS = verdict([["stories-mapped", ""], ["interfaces-defined", ""]]);
const PLAN_REFUSE = verdict([["stories-mapped", ""], ["interfaces-defined", "square has no story"]]);
const STORY_PASS = verdict([["behaviour-described", ""], ["ac-verifiable", ""]]);
const REQUEST_PASS = verdict([["need-described", ""], ["scope-covered", ""]]);

async function gate(root: string, stage: string, target: string, env: Readonly<Record<string, string>>): Promise<void> {
  const result = await fx(["gate", stage, target], root, env);
  if (result.code !== 0) throw new Error(`${stage} gate for ${target} failed: ${result.stdout}${result.stderr}`);
}

/**
 * The repository of AC-4: a plan and two stories gated with the verifier, everything committed, then a line of the
 * Scope reworded. Returns the count of the gate records before the amendment.
 */
async function prepare(repo: StoryRepo): Promise<number> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await mkdir(join(repo.root, REQ, "adr"), { recursive: true });
  await writeFile(join(repo.root, PLAN), PLAN_TEXT);
  await writeFile(join(repo.root, REQ, "adr", "P-1.md"), PROPOSAL);
  await writeFile(join(repo.root, REQ, "checklists", "architecture.yaml"), PLAN_CHECKLIST);
  await writeFile(join(repo.root, REQ, "checklists", "specs.yaml"), REQUEST_CHECKLIST);
  const fake = await fakeClaude(join(repo.root, "..", "fake-setup"), [PLAN_PASS, STORY_PASS, STORY_PASS]);
  await gate(repo.root, "architecture", "REQ-010", fake.env);
  for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) await gate(repo.root, "specs", target, fake.env);
  await git(["add", "-A"], repo.root);
  await git(["commit", "-q", "-m", "gated"], repo.root);
  const text = await readFile(join(repo.root, REQUEST_FILE), "utf8");
  expect(text).toContain(SCOPE);
  await writeFile(join(repo.root, REQUEST_FILE), text.replace(SCOPE, "- Double and half of a number."));
  return (await jsonLines(repo.root, GATES)).length;
}

describe("REQ-030/S-6 fx spec amend re-gates a stale plan first", () => {
  it("REQ-030/S-6/AC-4 re-gates the plan, then the stories, then the request, and commits", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PLAN_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"]])).toEqual([
        ["architecture", "REQ-010"],
        ["specs", "REQ-010/S-1"],
        ["specs", "REQ-010/S-2"],
        ["specs", "REQ-010"],
      ]);
      expect(result.stdout).toContain("gate architecture REQ-010: pass");
      expect(result.stdout).toContain("amended REQ-010: 1 files, re-gated architecture, REQ-010/S-1, REQ-010/S-2, REQ-010");

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["target"]).toBe("REQ-010");
      expect(amendment["architecture"]).toBe(true);
      expect(amendment["regated"]).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010"]);
    });
  }, 300_000);

  it("REQ-030/S-6/AC-4 a refused plan stops the amendment before the stories: one record, no commit", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const amendments = (await jsonLines(repo.root, AMENDMENTS)).length;
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PLAN_REFUSE, STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["architecture", "REQ-010", "fail"]]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toHaveLength(amendments);
    });
  }, 300_000);

  it("REQ-030/S-6/AC-4 a missing plan checklist stops the amendment before the stories: no story gate, no verifier", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepare(repo);
      const amendments = (await jsonLines(repo.root, AMENDMENTS)).length;
      await rm(join(repo.root, REQ, "checklists", "architecture.yaml"));
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("CHECKLIST_MISSING");
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]]), result.stdout).toEqual([]);
      expect(result.stdout).not.toContain("gate specs");
      expect(await fake.calls()).toEqual([]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toHaveLength(amendments);
    });
  }, 300_000);
});

const BREAKDOWN = `${REQ}/breakdown.md`;
const VERIFY_ALL = `${PROJECT}gates:\n  verify: [specs, architecture, breakdown]\n`;
const SQUARE_SCOPE = "- Square a number.";

/** The repository's request with a second Scope item, so that the breakdown's two stories each deliver one. */
const TWO_NEEDS_REQUEST = [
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
  SCOPE,
  SQUARE_SCOPE,
  "## Stories",
  "- S-1 — Double and half",
  "- S-2 — Square",
  "",
].join("\n");

/** A breakdown whose stories are the plan's and the repository's: S-1 delivers N-1, S-2 delivers N-2. */
const BREAKDOWN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Stories",
  "### S-1 — Double and half",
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

const BREAKDOWN_CHECKLIST = [
  "format: 1",
  "stage: breakdown",
  "target: REQ-010",
  "items:",
  ...["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${BREAKDOWN}#stories`]),
  "",
].join("\n");

const BREAKDOWN_PASS = verdict([["stories-sized", ""], ["mapping-faithful", ""]]);
const BREAKDOWN_REFUSE = verdict([["stories-sized", "S-1 holds two operations"], ["mapping-faithful", ""]]);
const STORY_REFUSE = verdict([["behaviour-described", "the halving is not described"], ["ac-verifiable", ""]]);

/**
 * The repository of REQ-031/S-5's AC-4: a breakdown, a plan and two stories gated with the verifier, in that order,
 * everything committed, then a line of the Scope reworded. Returns the count of the gate records before the amendment.
 */
async function prepareBreakdown(repo: StoryRepo): Promise<number> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY_ALL);
  await mkdir(join(repo.root, REQ, "adr"), { recursive: true });
  await writeFile(join(repo.root, BREAKDOWN), BREAKDOWN_TEXT);
  await writeFile(join(repo.root, REQ, "checklists", "breakdown.yaml"), BREAKDOWN_CHECKLIST);
  await writeFile(join(repo.root, PLAN), PLAN_TEXT);
  await writeFile(join(repo.root, REQ, "adr", "P-1.md"), PROPOSAL);
  await writeFile(join(repo.root, REQ, "checklists", "architecture.yaml"), PLAN_CHECKLIST);
  await writeFile(join(repo.root, REQ, "checklists", "specs.yaml"), REQUEST_CHECKLIST);
  const fake = await fakeClaude(join(repo.root, "..", "fake-setup"), [BREAKDOWN_PASS, PLAN_PASS, STORY_PASS, STORY_PASS]);
  await gate(repo.root, "breakdown", "REQ-010", fake.env);
  await gate(repo.root, "architecture", "REQ-010", fake.env);
  for (const target of ["REQ-010/S-1", "REQ-010/S-2"]) await gate(repo.root, "specs", target, fake.env);
  await git(["add", "-A"], repo.root);
  await git(["commit", "-q", "-m", "gated"], repo.root);
  const text = await readFile(join(repo.root, REQUEST_FILE), "utf8");
  expect(text).toContain(SCOPE);
  await writeFile(join(repo.root, REQUEST_FILE), text.replace(SCOPE, "- Double and half of a number."));
  return (await jsonLines(repo.root, GATES)).length;
}

describe("REQ-031/S-5 fx spec amend re-gates a stale breakdown first", () => {
  it("REQ-031/S-5/AC-4 re-gates the breakdown, then the plan, the stories and the request, and commits", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepareBreakdown(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [BREAKDOWN_PASS, PLAN_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"]])).toEqual([
        ["breakdown", "REQ-010"],
        ["architecture", "REQ-010"],
        ["specs", "REQ-010/S-1"],
        ["specs", "REQ-010/S-2"],
        ["specs", "REQ-010"],
      ]);
      expect(result.stdout).toContain("gate breakdown REQ-010: pass");
      expect(result.stdout).toContain("amended REQ-010: 1 files, re-gated breakdown, architecture, REQ-010/S-1, REQ-010/S-2, REQ-010");

      expect(await git(["log", "-1", "--format=%s", BRANCH], repo.root)).toBe("spec(REQ-010): amend");
      const amendment = (await jsonLines(repo.root, AMENDMENTS)).at(-1) ?? {};
      expect(amendment["target"]).toBe("REQ-010");
      expect(amendment["breakdown"]).toBe(true);
      expect(amendment["architecture"]).toBe(true);
    }, { [REQUEST_FILE]: TWO_NEEDS_REQUEST });
  }, 300_000);

  it("REQ-031/S-5/AC-4 a refused breakdown stops the amendment before the plan: one record, no commit", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepareBreakdown(repo);
      const amendments = (await jsonLines(repo.root, AMENDMENTS)).length;
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [BREAKDOWN_REFUSE, PLAN_PASS, STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["breakdown", "REQ-010", "fail"]]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toHaveLength(amendments);
    }, { [REQUEST_FILE]: TWO_NEEDS_REQUEST });
  }, 300_000);

  it("REQ-031/S-5/AC-4 a refused story still lets the other story be gated after the breakdown and the plan, and skips the request", async () => {
    await withStoryRepo(async (repo) => {
      const before = await prepareBreakdown(repo);
      const amendments = (await jsonLines(repo.root, AMENDMENTS)).length;
      // A gate reuses its stored verdict when the verifier's input is unchanged (REQ-050/S-3): S-1 changes, and S-2 with it as it depends on S-1, so both run the verifier.
      const storyPath = join(repo.root, REQ, "stories", "S-1.md");
      const storyText = await readFile(storyPath, "utf8");
      expect(storyText).toContain("\nDouble and half.\n");
      await writeFile(storyPath, storyText.replace("\nDouble and half.\n", "\nDouble and half a number.\n"));
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [BREAKDOWN_PASS, PLAN_PASS, STORY_REFUSE, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const added = (await jsonLines(repo.root, GATES)).slice(before);
      expect(added.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([
        ["breakdown", "REQ-010", "pass"],
        ["architecture", "REQ-010", "pass"],
        ["specs", "REQ-010/S-1", "fail"],
        ["specs", "REQ-010/S-2", "pass"],
      ]);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
      expect(await jsonLines(repo.root, AMENDMENTS)).toHaveLength(amendments);
    }, { [REQUEST_FILE]: TWO_NEEDS_REQUEST });
  }, 300_000);
});

const STATE_FILES = [GATES, AMENDMENTS, ".factory/state/steps.jsonl", ".factory/state/runs.jsonl"];

/** The text of each state file, by path; `null` for a file that does not exist. */
async function stateTexts(root: string): Promise<Record<string, string | null>> {
  const texts: Record<string, string | null> = {};
  for (const file of STATE_FILES) texts[file] = await readFile(join(root, file), "utf8").catch(() => null);
  return texts;
}

describe("REQ-055/S-2 fx spec amend stops on a specs problem before any gate", () => {
  it("REQ-055/S-2/AC-2 a request amendment with a specs problem in a story pays no verifier and records nothing", async () => {
    await withStoryRepo(async (repo) => {
      await prepareBreakdown(repo);
      const storyPath = join(repo.root, STORY);
      const storyText = await readFile(storyPath, "utf8");
      expect(storyText).toContain("When it is used\n");
      await writeFile(storyPath, storyText.replace("When it is used\n", ""));
      const before = await stateTexts(repo.root);
      // The setup ran the gates and their verifier, so these two hold records: an equal text below is not two missing files.
      expect(before[GATES]).toBeTruthy();
      expect(before[".factory/state/runs.jsonl"]).toBeTruthy();
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [BREAKDOWN_PASS, PLAN_PASS, STORY_PASS, STORY_PASS, REQUEST_PASS]);

      const result = await fx(["spec", "amend", "REQ-010", "--reason", REASON], repo.root, fake.env);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      const lines = output.split("\n");
      expect(lines.filter((line) => line.includes("AC_STRUCTURE")), output).toHaveLength(1);
      expect(lines.filter((line) => line.startsWith("gate "))).toEqual([]);
      expect(await fake.calls()).toEqual([]);
      expect(await stateTexts(repo.root)).toEqual(before);
      expect(await git(["branch", "--list", BRANCH], repo.root)).toBe("");
    }, { [REQUEST_FILE]: TWO_NEEDS_REQUEST });
  }, 300_000);
});
