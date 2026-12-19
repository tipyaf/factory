import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesignSession } from "../../../src/loop/design-session.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { ANSWERS, GATES } from "../../support/design-dossier.ts";
import {
  block,
  D1_FACTORY,
  designerFiles,
  designerRun,
  designGates,
  person,
  Q1,
  Q2,
  readText,
  steps,
  withFake,
  type SessionOutcome,
  withSessionRepo,
  type DecisionEntry,
} from "../../support/design-session.ts";
import { DARWIN, exists, PLATFORM_MESSAGE } from "../../support/designer-repo.ts";
import { fakeClaude, jsonLines, STEPS, type FakeClaude } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const D2_Q1: DecisionEntry = { id: "D-2", title: "Store where the maintainer says", by: "user", cites: "CODE-002", question: "Q-1" };

/** The answers file the third run leaves: Q-1 answered with its recommended answer. */
const Q1_ANSWERED = ["---", "format: 1", "request: REQ-010", "---", "## Answers", "", "### Q-1", "Answer: the maintainer", "Source: recommended", ""].join("\n");

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item) => item.code);
}

function expectPlatform(problems: readonly Problem[]): void {
  expect(codes(problems)).toEqual(["DESIGN_WRITE_COPY_UNSAFE"]);
  expect(problems[0]?.message).toContain(PLATFORM_MESSAGE);
}

async function promptCount(fake: FakeClaude): Promise<number> {
  return (await fake.prompts()).length;
}

describe("REQ-032/S-6 a session that is not interactive, aborted or out of turns gates nothing", () => {
  it("REQ-032/S-6/AC-3 without a terminal nothing starts, and an end of input keeps the answers written and gates nothing", async () => {
    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY], [Q1, Q2])]);
      const you = person(["", "use a queue"]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: false, ask: you.ask, say: you.say, gate: true }),
      );
      expect(codes(outcome.problems)).toEqual(["DESIGN_NOT_INTERACTIVE"]);
      expect(outcome.problems[0]?.message).toBe("fx design needs a terminal on stdin and stdout");
      expect(you.asked).toEqual([]);
      expect(await fake.calls()).toEqual([]);
      expect(await exists(repo.worktree)).toBe(false);
      expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
      for (const file of [STEPS, GATES, RUNS]) expect(await jsonLines(repo.root, file), file).toEqual([]);
    });

    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY], [Q1, Q2])]);
      const you = person(["", undefined]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );
      if (DARWIN) {
        expect(codes(outcome.problems)).toEqual(["DESIGN_SESSION_ABORTED"]);
        expect(outcome.problems[0]?.message).toBe("the session ended before every question was answered; run fx design REQ-010 again");
        expect(you.asked).toHaveLength(2);
        const answers = await readText(repo.root, ANSWERS);
        expect(answers).toContain("### Q-1");
        expect(answers).not.toContain("### Q-2");
      } else {
        expectPlatform(outcome.problems);
        expect(you.asked).toEqual([]);
        expect(await fake.calls()).toEqual([]);
      }
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
    });
  }, 300_000);

  it("REQ-032/S-6/AC-3 out of turns with a question open gates nothing, and the next session asks the open question before its first turn", async () => {
    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY], [Q1]), designerRun([D1_FACTORY, D2_Q1], [Q1, Q2])]);
      const you = person([""]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true, maxTurns: 2 }),
      );
      if (DARWIN) {
        expect(codes(outcome.problems)).toEqual(["DESIGN_SESSION_OPEN"]);
        expect(outcome.problems[0]?.message).toBe("2 turns ended with 1 blocking questions open (Q-2); run fx design REQ-010 again");
        expect(you.asked).toHaveLength(1);
        expect(you.saidAtAsk).toHaveLength(1);
        expect(await promptCount(fake)).toBe(2);
      } else {
        expectPlatform(outcome.problems);
        expect(you.asked).toEqual([]);
        expect(await fake.calls()).toEqual([]);
        // The dossier the third run leaves on macOS: Q-1 answered, Q-2 blocking and open.
        for (const [path, text] of Object.entries({ ...designerFiles([D1_FACTORY, D2_Q1], [Q1, Q2]), [ANSWERS]: Q1_ANSWERED })) {
          await mkdir(dirname(join(repo.root, path)), { recursive: true });
          await writeFile(join(repo.root, path), text);
        }
      }
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);

      const resumed = await fakeClaude(join(repo.parent, "fake-resumed"), [
        designerRun(
          [
            { id: "D-1", title: "Store where the maintainer says", by: "user", cites: "CODE-002", question: "Q-1" },
            { id: "D-2", title: "Deliver through a queue", by: "user", cites: "CODE-002", question: "Q-2" },
          ],
          [Q1, Q2],
        ),
      ]);
      const promptsAtAsk: number[] = [];
      const next = person(["use a queue"], async () => {
        promptsAtAsk.push(await promptCount(resumed));
      });
      const again = await withFake<SessionOutcome>(resumed, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: next.ask, say: next.say, gate: false }),
      );
      expect(next.asked).toHaveLength(1);
      expect(promptsAtAsk).toEqual([0]);
      const at = next.saidAtAsk[0] ?? 0;
      expect(next.said.slice(Math.max(0, at - 6), at)).toEqual(block(Q2));
      expect(next.said).not.toContain(block(Q1)[0]);
      if (DARWIN) {
        expect(again.problems, again.problems.map((item) => `${item.code} ${item.message}`).join("\n")).toEqual([]);
        const prompts = await resumed.prompts();
        expect(prompts).toHaveLength(1);
        expect((prompts[0] ?? "").split("\n").map((line) => line.trim())).toContain("Answer: use a queue");
      } else {
        expectPlatform(again.problems);
        expect(await resumed.calls()).toEqual([]);
      }
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
    });
  }, 300_000);
});
