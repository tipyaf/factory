import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, jsonLines, type FakeClaude } from "../../support/story-repo.ts";
import {
  CHECKLIST,
  checklistText,
  DARWIN,
  exists,
  expectCleanedUp,
  output,
  PLAN,
  PLATFORM_MESSAGE,
  PROPOSAL,
  PROPOSAL_TEXT,
  withArchitectRepo,
  type ArchitectRepo,
} from "../../support/architect-repo.ts";
import { BREAKDOWN, breakdownText, CHECKLIST as BREAKDOWN_CHECKLIST, checklistText as breakdownChecklist, REQUEST_TEXT } from "../../support/planner-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";
import { withoutCodes } from "../../support/prompt-quotes.ts";

const GATES = ".factory/state/gates.jsonl";
const BEGIN = "--- BEGIN breakdown.md ---";
const END = "--- END breakdown.md ---";
const FIRST_HEADING = "### S-1 — Double";

/** A valid plan of the breakdown's two stories; `secondTitle` replaces the title of S-2. */
function planText(secondTitle = "Halve"): string {
  return [
    "---",
    "format: 1",
    "request: REQ-010",
    "---",
    "## Modules",
    "The kernel gains a math module.",
    "## Interfaces",
    "- `double` — (n: number) => number",
    "- `half` — (n: number) => number",
    "## Data changes",
    "None.",
    "## Stories",
    FIRST_HEADING,
    "Component: kernel",
    "Depends on: none",
    "Interfaces: double",
    "Predicted files:",
    "- packages/kernel/src/double.ts",
    "",
    `### S-2 — ${secondTitle}`,
    "Component: kernel",
    "Depends on: S-1",
    "Interfaces: half",
    "Predicted files:",
    "- packages/kernel/src/half.ts",
    "",
    "## Decisions",
    "- D-1 — Compute with pure functions (cites: CODE-004)",
    "- D-2 — Keep the math in one module (cites: P-1)",
    "## Risks",
    "None.",
    "",
  ].join("\n");
}

function agentFiles(plan: string): Record<string, string> {
  return { [PLAN]: plan, [PROPOSAL]: PROPOSAL_TEXT, [CHECKLIST]: checklistText() };
}

/** S-5's repository with REQ-010's two-need request and its breakdown, uncommitted; the breakdown is gated unless `gated` is false. */
async function withBreakdownRepo(fn: (repo: ArchitectRepo) => Promise<void>, gated = true): Promise<void> {
  await withArchitectRepo(
    async (repo) => {
      if (gated) {
        const gate = await fx(["gate", "breakdown", "REQ-010"], repo.root);
        expect(gate.code, output(gate)).toBe(0);
        const records = await jsonLines(repo.root, GATES);
        expect(records.map((record) => [record["stage"], record["target"], record["result"]])).toEqual([["breakdown", "REQ-010", "pass"]]);
      }
      await fn(repo);
    },
    REQUEST_TEXT,
    { [BREAKDOWN]: breakdownText(), [BREAKDOWN_CHECKLIST]: breakdownChecklist() },
  );
}

/** Off macOS: the platform is asked first, so every run is refused before the agent and nothing is copied. */
async function expectPlatformRefusal(repo: ArchitectRepo, result: RunResult, fake: FakeClaude): Promise<void> {
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain("ARCH_WRITE_COPY_UNSAFE");
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
  for (const path of [PLAN, PROPOSAL, CHECKLIST]) expect(await exists(join(repo.root, path)), path).toBe(false);
}

describe("REQ-031/S-6 fx spec architect is given the breakdown and keeps to it", () => {
  it("REQ-031/S-6/AC-5 a gated breakdown is quoted in the prompt and a matching plan is copied", async () => {
    await withBreakdownRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: agentFiles(planText()) }]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake);
        return;
      }
      expect(result.code, output(result)).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      const prompt = withoutCodes(prompts[0] ?? "");
      const begin = prompt.indexOf(BEGIN);
      expect(begin).toBeGreaterThanOrEqual(0);
      const heading = prompt.indexOf(FIRST_HEADING, begin);
      expect(heading).toBeGreaterThan(begin);
      expect(prompt.indexOf(END, heading)).toBeGreaterThan(heading);
      for (const path of [PLAN, PROPOSAL, CHECKLIST]) expect(await exists(join(repo.root, path)), path).toBe(true);
      expect(await readFile(join(repo.root, PLAN), "utf8")).toBe(planText());
      await expectCleanedUp(repo);
    });
  });

  it("REQ-031/S-6/AC-5 a plan whose story title is not the breakdown's is refused and not copied", async () => {
    await withBreakdownRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: agentFiles(planText("Halve a number twice")) }]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake);
        return;
      }
      const printed = output(result);
      expect(result.code, printed).toBe(1);
      expect(printed).toContain("ARCH_WRITE_INVALID");
      expect(printed).toMatch(/\.factory\/requests\/REQ-010\/architecture\.md:\d+ PLAN_BREAKDOWN_TITLE/);
      expect(printed.indexOf("ARCH_WRITE_INVALID")).toBeLessThan(printed.indexOf("PLAN_BREAKDOWN_TITLE"));
      expect(await exists(join(repo.root, PLAN))).toBe(false);
      await expectCleanedUp(repo);
    });
  });

  it("REQ-031/S-6/AC-5 a breakdown with no breakdown record ends the run before the agent and before any worktree", async () => {
    await withBreakdownRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: agentFiles(planText()) }]);
      const result = await fx(["spec", "architect", "REQ-010", "--no-gate"], repo.root, fake.env);
      if (!DARWIN) {
        await expectPlatformRefusal(repo, result, fake);
        return;
      }
      expect(result.code, output(result)).toBe(1);
      expect(output(result)).toContain("ARCH_WRITE_BREAKDOWN_NOT_GATED");
      expect(await fake.calls()).toEqual([]);
      expect(await exists(repo.worktree)).toBe(false);
      expect(await exists(join(repo.root, PLAN))).toBe(false);
    }, false);
  });
});
