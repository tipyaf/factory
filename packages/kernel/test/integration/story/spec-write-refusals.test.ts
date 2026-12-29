import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, REQ, STORY, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  DARWIN,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectNothingCopied,
  expectPlatformRefusal,
  output,
  REQUEST,
  requestChecklist,
  WRITTEN_REQUEST,
  withSpecRepo,
} from "../../support/spec-write-repo.ts";

const STRAY = "packages/kernel/src/x.ts";

interface Refusal {
  readonly name: string;
  readonly run: FakeRun;
  /** The code the output and the record must hold. */
  readonly code: string;
  /** What the output must hold besides the code. */
  readonly printed: string | RegExp;
}

const REFUSALS: readonly Refusal[] = [
  {
    name: "ACs not numbered from 1",
    run: { write: { ...AGENT_FILES, [STORY]: (AGENT_FILES[STORY] ?? "").replace("### AC-1 — Doubles", "### AC-3 — Doubles") } },
    code: "AC_NUMBERING",
    printed: /\.factory\/requests\/REQ-010\/stories\/S-1\.md:\d+ AC_NUMBERING/,
  },
  {
    name: "a stray write",
    run: { write: { ...AGENT_FILES, [STRAY]: "export const x = 1;\n" } },
    code: "SPEC_WRITE_SCOPE",
    printed: STRAY,
  },
  {
    name: "a reworded Need",
    run: { write: { ...AGENT_FILES, [REQUEST]: WRITTEN_REQUEST.replace("Numbers.", "Integers and fractions.") } },
    code: "SPEC_WRITE_PROTECTED",
    printed: "Need",
  },
  {
    name: "a request checklist of another request",
    run: { write: { ...AGENT_FILES, [`${REQ}/checklists/specs.yaml`]: requestChecklist("REQ-011") } },
    code: "CHECKLIST_TARGET",
    printed: /\.factory\/requests\/REQ-010\/checklists\/specs\.yaml:\d+ CHECKLIST_TARGET/,
  },
];

const HEADERS: Readonly<Record<string, string>> = { AC_NUMBERING: "SPEC_WRITE_INVALID", CHECKLIST_TARGET: "SPEC_WRITE_INVALID" };

/** The first run and its two correction rounds (REQ-076/S-3): the stand-in writer makes the same mistake each time. */
const RUNS = 3;

describe("REQ-028/S-5 an invalid output, a stray write or a rewritten request copies nothing", () => {
  it("REQ-028/S-5/AC-4 each refused run exits 1, copies nothing, records its problems and removes its worktree", async () => {
    // One repository per refusal: the rounds are counted from the records of the request.
    for (const refusal of REFUSALS) {
      await withSpecRepo(async (repo) => {
        const fake = await fakeClaude(join(repo.parent, "fake"), [refusal.run]);
        const result = await fx(["spec", "write", "REQ-010"], repo.root, fake.env);
        if (!DARWIN) {
          await expectPlatformRefusal(repo, result, fake, 1);
          return;
        }
        const printed = output(result);
        expect(result.code, `${refusal.name}\n${printed}`).toBe(1);
        expect(await fake.prompts(), refusal.name).toHaveLength(RUNS);
        expect(printed, refusal.name).toContain(HEADERS[refusal.code] ?? refusal.code);
        if (typeof refusal.printed === "string") expect(printed, refusal.name).toContain(refusal.printed);
        else expect(printed, refusal.name).toMatch(refusal.printed);
        await expectNothingCopied(repo.root);
        expect(await exists(join(repo.root, STRAY)), refusal.name).toBe(false);
        expect(await expectFailRecord(repo.root, RUNS, printed), refusal.name).toContain(refusal.code);
        await expectCleanedUp(repo);
      });
    }
  }, 300_000);
});
