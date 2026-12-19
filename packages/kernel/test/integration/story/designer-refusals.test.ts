import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesigner } from "../../../src/loop/designer.ts";
import { fakeClaude, type FakeRun } from "../../support/story-repo.ts";
import {
  AGENT_FILES,
  ANSWERS,
  checklistText,
  DARWIN,
  DECISIONS,
  decisionsText,
  DESIGN_CHECKLIST,
  exists,
  expectCleanedUp,
  expectFailRecord,
  expectFiles,
  expectNothingStarted,
  expectPlatformProblem,
  inProcess,
  problemLines,
  Q1_QUESTION,
  QUESTIONS,
  questionsText,
  REQUEST,
  REQUEST_TEXT,
  TYPED_ANSWERS,
  withDesignerRepo,
  type Returned,
} from "../../support/designer-repo.ts";

const STRAY = "packages/kernel/src/x.ts";

/** The main checkout as the first turn left it: the four files, the person's answer to Q-1, the request. */
const FIRST_TURN: Readonly<Record<string, string>> = { ...AGENT_FILES, [ANSWERS]: TYPED_ANSWERS };

interface Refusal {
  readonly name: string;
  readonly run: FakeRun;
  /** The code of the returned problem. */
  readonly code: string;
  /** What the problem's message must hold, or match. */
  readonly named: string | RegExp;
}

const WITHOUT_CHECKLIST: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(AGENT_FILES).filter(([path]) => path !== DESIGN_CHECKLIST));

const INVALID_OUTPUTS: readonly Refusal[] = [
  {
    name: "a question with no Why",
    run: { write: { ...AGENT_FILES, [QUESTIONS]: questionsText(false) } },
    code: "DESIGN_WRITE_INVALID",
    named: /^\.factory\/requests\/REQ-010\/dossier\/questions\.md:\d+ DOSSIER_QUESTION_FIELD /,
  },
  {
    name: "a checklist of another request",
    run: { write: { ...AGENT_FILES, [DESIGN_CHECKLIST]: checklistText("REQ-011") } },
    code: "DESIGN_WRITE_INVALID",
    named: /^\.factory\/requests\/REQ-010\/checklists\/design\.yaml:\d+ CHECKLIST_TARGET /,
  },
  {
    name: "a deleted checklist",
    run: { write: WITHOUT_CHECKLIST, delete: [DESIGN_CHECKLIST] },
    code: "DESIGN_WRITE_INVALID",
    named: "checklists/design.yaml was not written",
  },
  {
    name: "a user decision no answer backs",
    run: { write: { ...AGENT_FILES, [DECISIONS]: decisionsText("user", "Q-2") } },
    code: "DESIGN_WRITE_INVALID",
    named: /^\.factory\/requests\/REQ-010\/dossier\/decisions\.md:\d+ DOSSIER_USER_DECISION_UNANSWERED /,
  },
];

const TOUCHED: readonly Refusal[] = [
  {
    name: "a stray write",
    run: { write: { ...AGENT_FILES, [STRAY]: "export const x = 1;\n" } },
    code: "DESIGN_WRITE_SCOPE",
    named: STRAY,
  },
  {
    name: "rewritten answers",
    run: { write: { ...AGENT_FILES, [ANSWERS]: TYPED_ANSWERS.replace("integers and nothing else", "fractions too") } },
    code: "DESIGN_WRITE_PROTECTED",
    named: "dossier/answers.md",
  },
  {
    name: "a reworded Need",
    run: { write: { ...AGENT_FILES, [REQUEST]: REQUEST_TEXT.replace("Numbers.", "Integers and fractions.") } },
    code: "DESIGN_WRITE_PROTECTED",
    named: "request.md",
  },
  {
    name: "a reworded answered question",
    run: { write: { ...AGENT_FILES, [QUESTIONS]: questionsText(true, "Question: Which integers are accepted?") } },
    code: "DESIGN_WRITE_ANSWERED_CHANGED",
    named: "Q-1",
  },
];

function expectRefused(result: Returned, refusal: Refusal): void {
  const lines = problemLines(result);
  expect(result.ok, `${refusal.name}\n${lines}`).toBe(false);
  const found = result.problems.some(
    (item) => item.code === refusal.code && (typeof refusal.named === "string" ? item.message.includes(refusal.named) : refusal.named.test(item.message)),
  );
  expect(found, `${refusal.name}: ${refusal.code} ${String(refusal.named)}\n${lines}`).toBe(true);
}

/** Runs each refusal as a turn 2 on the repository of a done first turn. */
async function eachRefusal(refusals: readonly Refusal[]): Promise<void> {
  await withDesignerRepo(
    async (repo) => {
      const fake = await fakeClaude(
        join(repo.parent, "fake"),
        refusals.map((refusal) => refusal.run),
      );
      for (const [index, refusal] of refusals.entries()) {
        const result = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 2 }));
        expect(result.printed, refusal.name).toBe("");
        if (DARWIN) {
          expectRefused(result, refusal);
          expect(await fake.prompts(), refusal.name).toHaveLength(index + 1);
          await expectCleanedUp(repo);
        } else {
          expectPlatformProblem(result);
          await expectNothingStarted(repo, fake);
        }
        await expectFiles(repo.root, { ...FIRST_TURN, [REQUEST]: REQUEST_TEXT });
        expect(await exists(join(repo.root, STRAY)), refusal.name).toBe(false);
        const record = await expectFailRecord(repo.root, index + 1, result);
        expect(record["attempt"], refusal.name).toBe(2);
      }
    },
    REQUEST_TEXT,
    FIRST_TURN,
  );
}

describe("REQ-032/S-5 an invalid output, a stray write or a touched request copies nothing", () => {
  it("REQ-032/S-5/AC-4 an invalid dossier or checklist copies nothing, records its problems and removes the worktree", async () => {
    await eachRefusal(INVALID_OUTPUTS);
  }, 300_000);

  it("REQ-032/S-5/AC-4 a stray write, touched answers, a touched request or a reworded answered question copies nothing", async () => {
    await eachRefusal(TOUCHED);
  }, 300_000);
  it("REQ-032/S-5/AC-4 a reworded answered question is refused when the main checkout's Q-1 holds a line that is not a field or its Question field in another form", async () => {
    // The checker reads `Question : X` and an indented `Question: X` as the Question field (MEDIUM-1 of the PR #166 verify).
    const forms = [
      { main: `${Q1_QUESTION}\nNote: see the ticket`, reworded: "Question: Which numbers and fractions are accepted?" },
      { main: "Question : Which numbers are accepted?", reworded: "Question : Which numbers and fractions are accepted?" },
      { main: " Question: Which numbers are accepted?", reworded: " Question: Which numbers and fractions are accepted?" },
    ];
    for (const form of forms) {
      const main = { ...FIRST_TURN, [QUESTIONS]: questionsText().replace(Q1_QUESTION, form.main) };
      await withDesignerRepo(
        async (repo) => {
          const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: { ...AGENT_FILES, [QUESTIONS]: questionsText(true, form.reworded) } }]);
          const result = await inProcess(fake, () => runDesigner({ root: repo.root, request: "REQ-010", turn: 2 }));
          expect(result.printed, form.main).toBe("");
          if (DARWIN) {
            expectRefused(result, { name: `a reworded answered question after ${JSON.stringify(form.main)}`, run: {}, code: "DESIGN_WRITE_ANSWERED_CHANGED", named: "Q-1" });
            await expectCleanedUp(repo);
          } else {
            expectPlatformProblem(result);
            await expectNothingStarted(repo, fake);
          }
          await expectFiles(repo.root, { ...main, [REQUEST]: REQUEST_TEXT });
          const record = await expectFailRecord(repo.root, 1, result);
          expect(record["attempt"], form.main).toBe(2);
        },
        REQUEST_TEXT,
        main,
      );
    }
  }, 300_000);
});
