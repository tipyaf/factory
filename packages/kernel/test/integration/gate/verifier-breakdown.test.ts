import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readGateVerify } from "../../../src/story/config.ts";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, REQ, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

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
