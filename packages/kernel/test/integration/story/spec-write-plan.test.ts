import { mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, REQ, STORY, type FakeRun } from "../../support/story-repo.ts";
import { AGENT_FILES, DARWIN, exists, output, PLATFORM_MESSAGE, REQUEST, REQUEST_TEXT, withSpecRepo, type SpecRepo } from "../../support/spec-write-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const PLAN = `${REQ}/architecture.md`;
const CHECKLIST = `${REQ}/checklists/architecture.yaml`;

/** The plan of the two stories `AGENT_FILES` writes: S-1 predicts `math.ts`, S-2 depends on S-1 and predicts `square.ts`. */
const PLAN_TEXT = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Modules",
  "The kernel gains a math module: plan marker 9f3a.",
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
  "- D-1 — One pure function per operation (cites: TST-001)",
  "",
  "## Risks",
  "None.",
  "",
].join("\n");

const CHECKLIST_TEXT = [
  "format: 1",
  "stage: architecture",
  "target: REQ-010",
  "items:",
  ...[
    ["stories-mapped", "stories"],
    ["interfaces-defined", "interfaces"],
    ["files-predicted", "stories"],
    ["choices-cited", "decisions"],
  ].flatMap(([id, anchor]) => [`  - id: ${id ?? ""}`, "    state: covered", `    anchor: ${PLAN}#${anchor ?? ""}`]),
  "",
].join("\n");

/** The same plan with a decision that cites the proposal `P-1` of the request's `adr/` folder. */
const CITING_PLAN = PLAN_TEXT.replace("(cites: TST-001)", "(cites: TST-001, P-1)");

const PROPOSAL = `${REQ}/adr/P-1.md`;
const PROPOSAL_TEXT = ["---", "format: 1", "id: P-1", "title: One function per operation", "---", "## Context", "Math.", "## Decision", "Pure functions.", "## Consequences", "Small files.", ""].join("\n");

const OUTSIDE: FakeRun = {
  write: { ...AGENT_FILES, [STORY]: (AGENT_FILES[STORY] ?? "").replace("  - packages/kernel/src/math.ts", "  - packages/kernel/src/other.ts") },
};

/** Writes the empty `Stories` section, the plan (uncommitted) and its checklist, and `extra`, and gates the plan when `gated`. */
async function preparePlan(repo: SpecRepo, gated: boolean, extra: Readonly<Record<string, string>> = {}): Promise<void> {
  const files: Readonly<Record<string, string>> = { [REQUEST]: `${REQUEST_TEXT}## Stories\n`, [PLAN]: PLAN_TEXT, [CHECKLIST]: CHECKLIST_TEXT, ...extra };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(repo.root, path)), { recursive: true });
    await writeFile(join(repo.root, path), text);
  }
  if (!gated) return;
  const gate = await fx(["gate", "architecture", "REQ-010"], repo.root);
  if (gate.code !== 0) throw new Error(`architecture gate failed: ${output(gate)}`);
}

async function expectRefusedOffDarwin(result: RunResult, calls: () => Promise<unknown[]>): Promise<void> {
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await calls()).toEqual([]);
}

describe("REQ-030/S-7 fx spec write follows the plan", () => {
  it("REQ-030/S-7/AC-4 stories that match a gated plan are written and the prompt holds the plan", async () => {
    await withSpecRepo(async (repo) => {
      await preparePlan(repo, true, { [PLAN]: CITING_PLAN, [PROPOSAL]: PROPOSAL_TEXT });
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedOffDarwin(result, () => fake.calls());
        return;
      }
      expect(result.code, output(result)).toBe(0);
      expect(output(result)).toContain("spec write REQ-010: 2 stories written");
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain(CITING_PLAN.trim());
    });
  }, 120_000);

  it("REQ-030/S-7/AC-4 a story predicting a file the plan does not list is refused and nothing is copied", async () => {
    await withSpecRepo(async (repo) => {
      await preparePlan(repo, true);
      const fake = await fakeClaude(join(repo.parent, "fake"), [OUTSIDE]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectRefusedOffDarwin(result, () => fake.calls());
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      const line = /^\.factory\/requests\/REQ-010\/stories\/S-1\.md:\d+ PLAN_FILES_OUTSIDE/m.exec(printed);
      expect(line, printed).not.toBeNull();
      const header = printed.indexOf("SPEC_WRITE_INVALID");
      expect(header, printed).toBeGreaterThan(-1);
      expect(header).toBeLessThan(line?.index ?? -1);
      expect(await readdir(join(repo.root, REQ, "stories"))).toEqual([]);
    });
  }, 120_000);

  it("REQ-030/S-7/AC-4 a plan with no passing architecture gate is refused before the spec writer runs", async () => {
    await withSpecRepo(async (repo) => {
      await preparePlan(repo, false);
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      const result = await fx(["spec", "write", "REQ-010", "--no-gate"], repo.root, fake.env);
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("SPEC_WRITE_PLAN_NOT_GATED");
      expect(await fake.calls()).toEqual([]);
      expect(await exists(repo.worktree)).toBe(false);
      expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
    });
  }, 120_000);
});
