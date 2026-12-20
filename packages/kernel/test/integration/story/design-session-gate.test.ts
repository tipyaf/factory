import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesignSession } from "../../../src/loop/design-session.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { ANSWERS, DECISIONS, DESIGN_CHECKLIST, DOMAIN, QUESTIONS } from "../../support/design-dossier.ts";
import {
  branchCommits,
  D1_FACTORY,
  designerRun,
  designGates,
  person,
  Q1,
  Q2,
  steps,
  uncommitted,
  verifierRun,
  withFake,
  type SessionOutcome,
  withSessionRepo,
  type DecisionEntry,
  type QuestionEntry,
} from "../../support/design-session.ts";
import { DARWIN, exists, PLATFORM_MESSAGE } from "../../support/designer-repo.ts";
import { fakeClaude, type FakeClaude } from "../../support/story-repo.ts";

/** A turn that leaves no blocking question: Q-1 is not blocking and the factory's decision traces it. */
const OPEN_FREE_QUESTION: QuestionEntry = { ...Q1, blocking: false, blocks: "nothing" };
const TRACING: DecisionEntry = { ...D1_FACTORY, question: "Q-1" };
const NO_BLOCKING = designerRun([TRACING], [OPEN_FREE_QUESTION]);
const DOSSIER_FILES = [DOMAIN, DECISIONS, QUESTIONS, DESIGN_CHECKLIST];

function lines(problems: readonly Problem[]): string {
  return problems.map((item) => `${item.path ?? ""}:${String(item.line)} ${item.code} ${item.message}`).join("\n");
}

/** Off macOS every run refuses at turn 1: the platform problem, no agent run, no gate and a failed `design_written`. */
async function expectPlatformRefusal(root: string, problems: readonly Problem[], fake: FakeClaude): Promise<void> {
  expect(problems.map((item) => item.code)).toEqual(["DESIGN_WRITE_COPY_UNSAFE"]);
  expect(problems[0]?.message).toContain(PLATFORM_MESSAGE);
  expect(await fake.calls()).toEqual([]);
  expect(await designGates(root)).toEqual([]);
  expect((await steps(root, "design_written")).map((record) => record["result"])).toEqual(["fail"]);
}

describe("REQ-032/S-6 an invalid turn ends the session, --no-gate stops before the gate, a refused gate commits nothing", () => {
  it("REQ-032/S-6/AC-4 a turn whose question has no Why ends the session before any question or gate, and copies nothing", async () => {
    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [designerRun([D1_FACTORY], [{ ...Q1, why: null }, Q2]), verifierRun()]);
      const you = person(["", ""]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );
      expect(you.asked).toEqual([]);
      if (!DARWIN) {
        await expectPlatformRefusal(repo.root, outcome.problems, fake);
        return;
      }
      expect(outcome.problems.length, lines(outcome.problems)).toBeGreaterThan(0);
      expect(new Set(outcome.problems.map((item) => item.code))).toEqual(new Set(["DESIGN_WRITE_INVALID"]));
      expect(
        outcome.problems.some((item) => /\.factory\/requests\/REQ-010\/dossier\/questions\.md:\d+ DOSSIER_QUESTION_FIELD/.test(item.message)),
        lines(outcome.problems),
      ).toBe(true);
      expect(await designGates(repo.root)).toEqual([]);
      expect((await steps(repo.root, "design_written")).map((record) => record["result"])).toEqual(["fail"]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
      for (const path of [DOMAIN, DECISIONS, QUESTIONS, ANSWERS]) expect(await exists(join(repo.root, path)), path).toBe(false);
    });
  }, 300_000);

  it("REQ-032/S-6/AC-4 --no-gate stops after the loop: the dossier stays uncommitted and the next line names fx spec amend", async () => {
    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [NO_BLOCKING, verifierRun()]);
      const you = person([]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: false }),
      );
      if (!DARWIN) {
        await expectPlatformRefusal(repo.root, outcome.problems, fake);
        return;
      }
      expect(outcome.problems, lines(outcome.problems)).toEqual([]);
      expect(you.asked).toEqual([]);
      expect(you.said).toContain("design REQ-010: dossier written, 1 turns");
      expect(you.said.at(-1)).toBe('next: fx spec amend REQ-010 --reason "<text>"');
      expect(you.said.some((line) => line.startsWith("gate design"))).toBe(false);
      expect(await designGates(repo.root)).toEqual([]);
      expect(await steps(repo.root, "design_gated")).toEqual([]);
      expect(await fake.prompts()).toHaveLength(1);
      const changed = await uncommitted(repo.root);
      for (const path of DOSSIER_FILES) expect(changed, path).toContain(path);
      expect(await branchCommits(repo.root)).toEqual([]);
    });
  }, 300_000);

  it("REQ-032/S-6/AC-4 a gate the verifier refuses records a failed design_gated, commits nothing and says how to amend", async () => {
    await withSessionRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [NO_BLOCKING, verifierRun("domain.md is in French")]);
      const you = person([]);
      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );
      if (!DARWIN) {
        await expectPlatformRefusal(repo.root, outcome.problems, fake);
        return;
      }
      const refused = outcome.problems.filter((item) => item.code === "VERIFIER_REFUSED");
      expect(refused.map((item) => [item.path, item.message]), lines(outcome.problems)).toEqual([[DOMAIN, "english: domain.md is in French"]]);

      const gated = await steps(repo.root, "design_gated");
      expect(gated.map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "fail"]]);
      const recorded = (gated[0]?.["problems"] ?? []) as Record<string, unknown>[];
      const inRecord = recorded.filter((item) => item["code"] === "VERIFIER_REFUSED");
      expect(inRecord.map((item) => [item["path"], item["message"]])).toEqual([[DOMAIN, "english: domain.md is in French"]]);
      expect(typeof inRecord[0]?.["line"]).toBe("number");

      const changed = await uncommitted(repo.root);
      for (const path of DOSSIER_FILES) expect(changed, path).toContain(path);
      expect(await branchCommits(repo.root)).toEqual([]);
      expect(you.said.at(-1)).toBe('fix the files, then run fx spec amend REQ-010 --reason "<text>"');
    });
  }, 300_000);
});
