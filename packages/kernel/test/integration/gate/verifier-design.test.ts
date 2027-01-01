import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readGateVerify } from "../../../src/story/config.ts";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, STEPS, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const DOSSIER = `${REQ}/dossier`;
const DOMAIN = `${DOSSIER}/domain.md`;
const DECISIONS = `${DOSSIER}/decisions.md`;
const QUESTIONS = `${DOSSIER}/questions.md`;
const ANSWERS = `${DOSSIER}/answers.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, design]\n`;
const RULE_TEXT = "Checks report problems as values: unique-rule-text.";
const RULE = `---\nformat: 1\nid: CODE-002\nkind: default\n---\n${RULE_TEXT}\n`;
const REASON = "domain.md is in French";
const DECISION_HEADING = "### D-1 — Keep one dossier per request";
const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

const DOMAIN_LINES: readonly string[] = [
  ...FRONT,
  "## Actors",
  "A maintainer.",
  "",
  "## Data",
  "The request folder.",
  "",
  "## Business rules",
  "- R-1 — A request has one dossier.",
  "",
  "## Edge cases",
  "A request with no scope.",
  "",
  "## Permissions",
  "Any maintainer.",
  "",
  "## Volumes",
  "One dossier per request.",
];
const DECISIONS_LINES: readonly string[] = [
  ...FRONT,
  "## Decisions",
  "",
  DECISION_HEADING,
  "Decided by: factory",
  "Cites: CODE-002",
  "Why: the request is the unit of design.",
  "Question: Q-1",
];
const QUESTIONS_LINES: readonly string[] = [
  ...FRONT,
  "## Questions",
  "",
  "### Q-1 — Who validates",
  "Question: Who validates the dossier?",
  "Blocking: no",
  "Blocks: nothing",
  "Recommended: the maintainer",
  "Why: only a person validates",
  "Rules: none",
];
const BLOCKING_LINES: readonly string[] = [
  ...QUESTIONS_LINES,
  "",
  "### Q-2 — Who deploys",
  "Question: Who deploys the factory?",
  "Blocking: yes",
  "Blocks: the design",
  "Recommended: the maintainer",
  "Why: someone must",
  "Rules: none",
];
const ANSWERS_LINES: readonly string[] = [...FRONT, "## Answers", "", "### Q-1", "Answer: the maintainer", "Source: recommended"];

const CHECKLIST = [
  "format: 1",
  "stage: design",
  "target: REQ-010",
  "items:",
  ...(
    [
      ["domain-complete", `${DOMAIN}#business-rules`],
      ["questions-resolved", `${QUESTIONS}#questions`],
      ["decisions-recorded", `${DECISIONS}#decisions`],
      ["request-faithful", `${REQ}/request.md#need`],
      ["rules-respected", `${DECISIONS}#decisions`],
      ["english", `${DOMAIN}#actors`],
    ] as const
  ).flatMap(([id, anchor]) => [`  - id: ${id}`, "    state: covered", `    anchor: ${anchor}`]),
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

const PASS = verdict([["request-faithful", "pass"], ["rules-respected", "pass"], ["english", "pass"]]);
const REFUSE = verdict([["request-faithful", "pass"], ["rules-respected", "pass"], ["english", "refuse", REASON]]);

/** The repository of AC-3, written after `withStoryRepo` built it: the four base dossier files, the checklist, the rule CODE-002 and `gates.verify`. */
async function prepare(repo: StoryRepo, questions: readonly string[] = QUESTIONS_LINES): Promise<void> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await writeFile(join(repo.root, ".factory", "rules", "CODE-002.md"), RULE);
  await mkdir(join(repo.root, DOSSIER), { recursive: true });
  await writeFile(join(repo.root, DOMAIN), `${DOMAIN_LINES.join("\n")}\n`);
  await writeFile(join(repo.root, DECISIONS), `${DECISIONS_LINES.join("\n")}\n`);
  await writeFile(join(repo.root, QUESTIONS), `${questions.join("\n")}\n`);
  await writeFile(join(repo.root, ANSWERS), `${ANSWERS_LINES.join("\n")}\n`);
  await writeFile(join(repo.root, REQ, "checklists", "design.yaml"), CHECKLIST);
}

describe("REQ-032/S-3 fx gate design on a request", () => {
  it("REQ-032/S-3/AC-3 the gate of a dossier runs the verifier and records the run", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      // An amendment after the stories: the spec writer added a reason to `Notes`, and the kernel recorded it.
      const added = "No probe: the writer says so.";
      await appendFile(join(repo.root, REQ, "request.md"), `\n## Notes\n\nA person wrote this note.\n${added}\n`);
      await appendFile(join(repo.root, STEPS), `${JSON.stringify({ at: "2026-01-01T00:00:00.000Z", level: "L2", target: "REQ-010", step: "spec_written", result: "pass", notes: [added] })}\n`);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("gate design REQ-010: pass");
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "design", target: "REQ-010", result: "pass" });
      const runId = ((record?.["verifier"] ?? {}) as { run_id?: unknown }).run_id;
      expect(typeof runId).toBe("string");
      const runs = (await jsonLines(repo.root, RUNS)).filter((run) => run["run_id"] === runId);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ agent: "verifier", step: "verify", target: "REQ-010" });
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      const promptLines = (prompts[0] ?? "").split("\n").map((line) => line.trim());
      expect(promptLines).toContain(DECISION_HEADING);
      expect(promptLines).toContain("Answer: the maintainer");
      expect(prompts[0]).toContain(RULE_TEXT);
      expect(promptLines).toContain("A person wrote this note.");
      expect(promptLines).not.toContain(added);
      expect(promptLines).not.toContain("## Stories");
      expect(existsSync(join(repo.root, ".fx", "verdict.yaml"))).toBe(false);
    });
  });

  it("REQ-032/S-3/AC-4 a refused item fails the gate on dossier/domain.md", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout.split("\n")).toContain(`${DOMAIN}:1 VERIFIER_REFUSED english: ${REASON}`);
      expect(result.stdout).toContain("gate design REQ-010: fail");
    });
  });

  it("REQ-032/S-3/AC-4 a dossier with an open blocking question never reaches the verifier", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo, BLOCKING_LINES);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("DESIGN_QUESTION_OPEN");
      expect(await fake.prompts()).toHaveLength(0);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "design", target: "REQ-010", result: "fail" });
      expect(record).not.toHaveProperty("verifier");
    });
  });

  it("REQ-032/S-3/AC-5 the repository verifies dossiers, a story target is refused, the status shows the stage and an override records it", async () => {
    const verify = readGateVerify(await readFile(join(repoRoot, ".factory", "project.yaml"), "utf8"));
    expect(verify).toContain("specs");
    expect(verify).toContain("design");
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const gate = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);
      const story = await fx(["gate", "design", "REQ-010/S-1"], repo.root, fake.env);
      expect(story.code).toBe(2);
      expect(story.stderr).toContain("stage design gates a request, not a story");
      const status = await fx(["gate", "status", "REQ-010"], repo.root);
      expect(status.stdout).toMatch(/^design: pass/m);
      const before = (await jsonLines(repo.root, OVERRIDES)).length;
      const override = await fx(["gate", "override", "design", "REQ-010", "--reason", "dossier reviewed by hand", "--cause", "spec"], repo.root);
      expect(override.code, override.stdout + override.stderr).toBe(0);
      expect(override.stdout).toContain("gate design REQ-010: overridden by");
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(overrides).toHaveLength(before + 1);
      expect(overrides.at(-1)).toMatchObject({ stage: "design", target: "REQ-010" });
    });
  });

  it("REQ-032/S-3/AC-3 a cited rule whose file is not .factory/rules/<ID>.md never reaches the verifier as an empty text", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      // The rule CODE-002 the decision cites lives in a file of another name.
      await rm(join(repo.root, ".factory", "rules", "CODE-002.md"));
      await writeFile(join(repo.root, ".factory", "rules", "CODE-002-copy.md"), RULE);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "design", "REQ-010"], repo.root, fake.env);
      const prompt = (await fake.prompts())[0] ?? "";
      // Either the gate refuses the missing rule text, or the verifier is given the rule's text.
      expect(result.code !== 0 || prompt.includes(RULE_TEXT), result.stdout + result.stderr + prompt).toBe(true);
    });
  });
});
