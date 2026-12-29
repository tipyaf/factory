import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readGateVerify } from "../../../src/story/config.ts";
import { appendLine, fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, STEPS, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const GATES = ".factory/state/gates.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const PLAN = `${REQ}/architecture.md`;
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const VERIFY = `${PROJECT}gates:\n  verify: [specs, architecture]\n`;
const REASON = "no shape for parse";

const PLAN_LINES: readonly string[] = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a math module.",
  "",
  "## Interfaces",
  "- `double` — (n: number) => number",
  "- `half` — (n: number) => number",
  "- `square` — (n: number) => number",
  "",
  "## Data changes",
  "None.",
  "",
  "## Stories",
  "### S-1 — Double and half",
  "Component: kernel",
  "Depends on: none",
  "Interfaces: double, half",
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
  "- D-2 — Square after double (cites: P-1)",
  "",
  "## Risks",
  "None.",
];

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
  "Each operation is one pure function: unique-proposal-text.",
  "",
  "## Consequences",
  "Each is tested alone.",
].join("\n");

const ANCHORS: Readonly<Record<string, string>> = {
  "stories-mapped": "stories",
  "interfaces-defined": "interfaces",
  "files-predicted": "stories",
  "choices-cited": "decisions",
};

const CHECKLIST = [
  "format: 1",
  "stage: architecture",
  "target: REQ-010",
  "items:",
  ...Object.entries(ANCHORS).flatMap(([id, heading]) => [`  - id: ${id}`, "    state: covered", `    anchor: ${PLAN}#${heading}`]),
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

const PASS = verdict([["stories-mapped", "pass"], ["interfaces-defined", "pass"]]);
const REFUSE = verdict([["stories-mapped", "pass"], ["interfaces-defined", "refuse", REASON]]);

/** The repository of AC-3: a valid plan, one proposal, the checklist and `gates.verify` listing both stages. */
async function prepare(repo: StoryRepo, plan: readonly string[] = PLAN_LINES): Promise<void> {
  await writeFile(join(repo.root, ".factory", "project.yaml"), VERIFY);
  await mkdir(join(repo.root, REQ, "adr"), { recursive: true });
  await writeFile(join(repo.root, PLAN), plan.join("\n") + "\n");
  await writeFile(join(repo.root, REQ, "adr", "P-1.md"), PROPOSAL + "\n");
  await writeFile(join(repo.root, REQ, "checklists", "architecture.yaml"), CHECKLIST);
}

describe("REQ-030/S-3 fx gate architecture on a request", () => {
  it("REQ-030/S-3/AC-3 the gate of a plan runs the verifier and records the run", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "architecture", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("gate architecture REQ-010: pass");
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "architecture", target: "REQ-010", result: "pass" });
      const runId = ((record?.["verifier"] ?? {}) as { run_id?: unknown }).run_id;
      expect(typeof runId).toBe("string");
      const runs = (await jsonLines(repo.root, RUNS)).filter((run) => run["run_id"] === runId);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ agent: "verifier", step: "verify", target: "REQ-010" });
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("## Modules");
      expect(prompts[0]).toContain("Each operation is one pure function: unique-proposal-text.");
      expect(existsSync(join(repo.root, ".fx", "verdict.yaml"))).toBe(false);
    });
  });

  it("REQ-030/S-3/AC-4 a refused item fails the gate on architecture.md", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [REFUSE]);
      const result = await fx(["gate", "architecture", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout.split("\n")).toContain(`${PLAN}:1 VERIFIER_REFUSED interfaces-defined: ${REASON}`);
      expect(result.stdout).toContain("gate architecture REQ-010: fail");
    });
  });

  it("REQ-030/S-3/AC-4 a plan that fails layer 2 never reaches the verifier", async () => {
    await withStoryRepo(async (repo) => {
      const uncited = PLAN_LINES.map((line) => (line.startsWith("- D-2") ? "- D-2 — Square after double" : line));
      await prepare(repo, uncited);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const result = await fx(["gate", "architecture", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("DECISION_UNCITED");
      expect(await fake.calls()).toHaveLength(0);
      const record = (await jsonLines(repo.root, GATES)).at(-1);
      expect(record).toMatchObject({ stage: "architecture", target: "REQ-010", result: "fail" });
      expect(record).not.toHaveProperty("verifier");
    });
  });

  it("REQ-030/S-3/AC-5 a story target is refused, the status shows the stage and an override records it", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [PASS]);
      const gate = await fx(["gate", "architecture", "REQ-010"], repo.root, fake.env);
      expect(gate.code, gate.stdout + gate.stderr).toBe(0);
      const story = await fx(["gate", "architecture", "REQ-010/S-1"], repo.root, fake.env);
      expect(story.code).toBe(2);
      expect(story.stdout + story.stderr).toContain("stage architecture gates a request, not a story");
      const status = await fx(["gate", "status", "REQ-010"], repo.root);
      expect(status.stdout).toMatch(/^architecture: pass/m);
      const before = (await jsonLines(repo.root, OVERRIDES)).length;
      const override = await fx(["gate", "override", "architecture", "REQ-010", "--reason", "plan reviewed by hand", "--cause", "spec"], repo.root);
      expect(override.code, override.stdout + override.stderr).toBe(0);
      expect(override.stdout).toContain("gate architecture REQ-010: overridden by");
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(overrides).toHaveLength(before + 1);
      expect(overrides.at(-1)).toMatchObject({ stage: "architecture", target: "REQ-010" });
    });
  });

  it("REQ-030/S-3/AC-5 the repository's own project.yaml verifies specs and architecture", async () => {
    const verify = readGateVerify(await readFile(join(repoRoot, ".factory", "project.yaml"), "utf8"));
    expect(verify).toContain("specs");
    expect(verify).toContain("architecture");
  });
});

const BREAKDOWN = `${REQ}/breakdown.md`;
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
  "Needs: N-1",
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

describe("REQ-076/S-1 a writer's run leaves the breakdown and plan prompts as they were", () => {
  it("REQ-076/S-1/AC-4 the verifier of both gates gets the same prompt before and after the recorded run", async () => {
    await withStoryRepo(async (repo) => {
      await prepare(repo);
      await writeFile(join(repo.root, ".factory", "project.yaml"), `${PROJECT}gates:\n  verify: [specs, breakdown, architecture]\n`);
      await writeFile(join(repo.root, BREAKDOWN), BREAKDOWN_TEXT);
      await writeFile(join(repo.root, REQ, "checklists", "breakdown.yaml"), BREAKDOWN_CHECKLIST);
      const written = PROJECT_FILES[`${REQ}/request.md`] ?? "";
      const stories = "- S-1 — Double and half\n- S-2 — Square";
      expect(written).toContain(stories);
      const added = ["No security item: it adds two numbers only.", "No probe: it adds two numbers only."];
      const sized = verdict([["stories-sized", "pass"], ["mapping-faithful", "pass"]]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-verifier"), [sized, PASS, sized, PASS]);
      const gateBoth = async (request: string): Promise<void> => {
        await writeFile(join(repo.root, REQ, "request.md"), request);
        for (const stage of ["breakdown", "architecture"]) {
          const result = await fx(["gate", stage, "REQ-010", "--fresh"], repo.root, fake.env);
          expect(result.code, result.stdout + result.stderr).toBe(0);
        }
      };

      // The writer makes the story files too: none exists before its run.
      const files = ["S-1", "S-2"].map((id) => `${REQ}/stories/${id}.md`);
      for (const path of files) await rm(join(repo.root, path));
      await gateBoth(`${written.replace(stories, "None yet.")}\n\n## Notes\nAda asked for this.\n`);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: "REQ-010", step: "spec_written", result: "pass", files: [`${REQ}/request.md`], notes: added });
      for (const path of files) await writeFile(join(repo.root, path), PROJECT_FILES[path] ?? "");
      await gateBoth(`${written}\n\n## Notes\nAda asked for this.\n${added.join("\n")}\n`);

      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(4);
      expect(prompts[0]).toContain("Ada asked for this.");
      expect(prompts[2]).toBe(prompts[0]);
      expect(prompts[3]).toBe(prompts[1]);
    });
  });
});
