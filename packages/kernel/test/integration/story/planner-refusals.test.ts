import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  BREAKDOWN,
  breakdownText,
  CHECKLIST,
  checklistText,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  REQUEST,
  REQUEST_TEXT,
  withPlannerRepo,
} from "../../support/planner-repo.ts";

const STRAY = "packages/kernel/src/x.ts";

interface Refusal {
  readonly name: string;
  readonly run: FakeRun;
  /** The code the output and the record must hold. */
  readonly code: string;
  /** The code the output must hold above the problem lines. */
  readonly header?: string;
  /** What the output must hold besides the codes. */
  readonly printed: string | RegExp;
}

const REFUSALS: readonly Refusal[] = [
  {
    name: "a story with no Needs",
    run: { write: { ...AGENT_FILES, [BREAKDOWN]: breakdownText(false) } },
    code: "BREAKDOWN_STORY_FIELD",
    header: "BREAKDOWN_WRITE_INVALID",
    printed: /\.factory\/requests\/REQ-010\/breakdown\.md:\d+ BREAKDOWN_STORY_FIELD/,
  },
  {
    name: "a stray write",
    run: { write: { ...AGENT_FILES, [STRAY]: "export const x = 1;\n" } },
    code: "BREAKDOWN_WRITE_SCOPE",
    printed: STRAY,
  },
  {
    name: "a reworded Need",
    run: { write: { ...AGENT_FILES, [REQUEST]: REQUEST_TEXT.replace("Numbers.", "Integers and fractions.") } },
    code: "BREAKDOWN_WRITE_PROTECTED",
    printed: "request.md",
  },
  {
    name: "a checklist of another request",
    run: { write: { ...AGENT_FILES, [CHECKLIST]: checklistText("REQ-011") } },
    code: "CHECKLIST_TARGET",
    header: "BREAKDOWN_WRITE_INVALID",
    printed: /\.factory\/requests\/REQ-010\/checklists\/breakdown\.yaml:\d+ CHECKLIST_TARGET/,
  },
  {
    name: "no checklist",
    run: { write: { [BREAKDOWN]: AGENT_FILES[BREAKDOWN] ?? "" } },
    code: "BREAKDOWN_WRITE_INVALID",
    printed: "checklists/breakdown.yaml was not written",
  },
];

describe("REQ-031/S-4 an invalid output, a stray write or a touched request copies nothing", () => {
  it("REQ-031/S-4/AC-4 each refused run exits 1, copies nothing, records its problems and removes its worktree", async () => {
    await withPlannerRepo(async (repo) => {
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        REFUSALS.map((refusal) => refusal.run),
      );
      for (const [index, refusal] of REFUSALS.entries()) {
        const result = await fx(["spec", "breakdown", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake, index + 1);
          continue;
        }
        const printed = output(result);
        expect(result.code, `${refusal.name}\n${printed}`).toBe(1);
        expect(await fake.prompts(), refusal.name).toHaveLength(index + 1);
        expect(printed, refusal.name).toContain(refusal.code);
        if (refusal.header !== undefined) {
          expect(printed, refusal.name).toContain(refusal.header);
          expect(printed.indexOf(refusal.header), refusal.name).toBeLessThan(printed.indexOf(refusal.code));
        }
        if (typeof refusal.printed === "string") expect(printed, refusal.name).toContain(refusal.printed);
        else expect(printed, refusal.name).toMatch(refusal.printed);
        await expectNothingCopied(repo.root);
        expect(await exists(join(repo.root, STRAY)), refusal.name).toBe(false);
        expect(await expectFailRecord(repo.root, index + 1, printed), refusal.name).toContain(refusal.code);
        await expectCleanedUp(repo);
      }
    });
  }, 300_000);
});
