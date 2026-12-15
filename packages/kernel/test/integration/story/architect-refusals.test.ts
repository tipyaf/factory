import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, REQ, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  CHECKLIST,
  checklistText,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  PLAN,
  planText,
  PROPOSAL,
  REQUEST,
  REQUEST_TEXT,
  withArchitectRepo,
} from "../../support/architect-repo.ts";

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
    name: "an uncited decision",
    run: { write: { ...AGENT_FILES, [PLAN]: planText(true) } },
    code: "DECISION_UNCITED",
    header: "ARCH_WRITE_INVALID",
    printed: /\.factory\/requests\/REQ-010\/architecture\.md:\d+ DECISION_UNCITED/,
  },
  {
    name: "a stray write",
    run: { write: { ...AGENT_FILES, [STRAY]: "export const x = 1;\n" } },
    code: "ARCH_WRITE_SCOPE",
    printed: STRAY,
  },
  {
    name: "a reworded Need",
    run: { write: { ...AGENT_FILES, [REQUEST]: REQUEST_TEXT.replace("Numbers.", "Integers and fractions.") } },
    code: "ARCH_WRITE_PROTECTED",
    printed: "request.md",
  },
  {
    name: "a checklist of another request",
    run: { write: { ...AGENT_FILES, [CHECKLIST]: checklistText("REQ-011") } },
    code: "CHECKLIST_TARGET",
    header: "ARCH_WRITE_INVALID",
    printed: /\.factory\/requests\/REQ-010\/checklists\/architecture\.yaml:\d+ CHECKLIST_TARGET/,
  },
  {
    name: "no checklist",
    run: { write: { [PLAN]: AGENT_FILES[PLAN] ?? "", [PROPOSAL]: AGENT_FILES[PROPOSAL] ?? "" } },
    code: "ARCH_WRITE_INVALID",
    printed: "checklists/architecture.yaml was not written",
  },
];

describe("REQ-030/S-5 an invalid output, a stray write or a touched request copies nothing", () => {
  it("REQ-030/S-5/AC-4 each refused run exits 1, copies nothing, records its problems and removes its worktree", async () => {
    await withArchitectRepo(async (repo) => {
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        REFUSALS.map((refusal) => refusal.run),
      );
      for (const [index, refusal] of REFUSALS.entries()) {
        const result = await fx(["spec", "architect", "REQ-010"], repo.root, fake.env);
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
        expect(await exists(join(repo.root, REQ, "adr")), refusal.name).toBe(false);
        expect(await exists(join(repo.root, STRAY)), refusal.name).toBe(false);
        expect(await expectFailRecord(repo.root, index + 1, printed), refusal.name).toContain(refusal.code);
        await expectCleanedUp(repo);
      }
    });
  }, 300_000);
});
