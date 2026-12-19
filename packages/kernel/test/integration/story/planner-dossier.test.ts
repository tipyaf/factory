import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunResult } from "../../support/temp-workspace.ts";
import { gateDesign, NOT_VALIDATED, validate } from "../../support/breakdown-dossier.ts";
import { ANSWERS, DECISIONS, DOMAIN, dossierFiles, QUESTIONS } from "../../support/design-dossier.ts";
import { fakeClaude, fx, REQ, type FakeClaude } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  BREAKDOWN,
  breakdownWrittenRecords,
  CHECKLIST,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  output,
  PLATFORM_MESSAGE,
  REQUEST,
  REQUEST_TEXT,
  withPlannerRepo,
  type PlannerRepo,
} from "../../support/planner-repo.ts";

const FILES = dossierFiles();
const DOSSIER_PATHS = [DOMAIN, DECISIONS, QUESTIONS, ANSWERS];
const HEADING = "### D-1 — Keep one dossier per request";

/** The heading line sits after a `--- BEGIN` line and before the next `--- END` line. */
function quoted(prompt: string, line: string): boolean {
  const lines = prompt.split("\n");
  const at = lines.indexOf(line);
  if (at < 0) return false;
  const begin = lines.slice(0, at).findLastIndex((text) => text.startsWith("--- BEGIN "));
  const end = lines.slice(at + 1).findIndex((text) => text.startsWith("--- END "));
  const between = lines.slice(begin + 1, at);
  return begin >= 0 && end >= 0 && !between.some((text) => text.startsWith("--- END "));
}

/** The main checkout's request folder holds the request and the dossier only, as they were. */
async function expectNothingCopied(root: string): Promise<void> {
  const names = (await readdir(join(root, REQ))).filter((name) => name !== "checklists");
  expect(names.sort()).toEqual(["dossier", "request.md"]);
  expect(await exists(join(root, BREAKDOWN))).toBe(false);
  expect(await exists(join(root, CHECKLIST))).toBe(false);
  expect(await readFile(join(root, REQUEST), "utf8")).toBe(REQUEST_TEXT);
}

/** Step 0(a) off macOS: the platform refusal, no agent call and no worktree. */
async function expectPlatformRefusal(repo: PlannerRepo, result: RunResult, fake: FakeClaude): Promise<void> {
  expect(result.code, output(result)).toBe(1);
  expect(output(result)).toContain("BREAKDOWN_WRITE_COPY_UNSAFE");
  expect(output(result)).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await exists(repo.worktree)).toBe(false);
  expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
}

describe("REQ-032/S-7 fx spec breakdown reads a validated dossier", () => {
  it("REQ-032/S-7/AC-6 the planner runs on a validated dossier and is given it in its prompt", async () => {
    await withPlannerRepo(
      async (repo) => {
        await gateDesign(repo.root);
        await validate(repo.root);
        const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
        const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake);
          return;
        }
        expect(result.code, output(result)).toBe(0);
        const prompts = await fake.prompts();
        expect(prompts).toHaveLength(1);
        expect(quoted(prompts[0] ?? "", HEADING), prompts[0]).toBe(true);
        for (const path of DOSSIER_PATHS) expect(await readFile(join(repo.root, path), "utf8"), path).toBe(FILES[path]);
        const records = await breakdownWrittenRecords(repo.root);
        expect(records.map((record) => record["result"])).toContain("pass");
        await expectCleanedUp(repo);
      },
      undefined,
      FILES,
    );
  }, 180_000);

  it("REQ-032/S-7/AC-6 the planner is refused a dossier that is not validated, before anything runs", async () => {
    await withPlannerRepo(
      async (repo) => {
        await gateDesign(repo.root);
        const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
        const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake);
          return;
        }
        expect(result.code, output(result)).toBe(1);
        expect(output(result)).toContain("BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED");
        expect(output(result)).toContain(NOT_VALIDATED);
        expect(await fake.calls()).toEqual([]);
        expect(await exists(repo.worktree)).toBe(false);
        await expectCleanedUp(repo);
        await expectNothingCopied(repo.root);
        const problems = await expectFailRecord(repo.root, 1, output(result));
        expect(problems).toContain("BREAKDOWN_WRITE_DESIGN_NOT_VALIDATED");
      },
      undefined,
      FILES,
    );
  }, 120_000);
});
