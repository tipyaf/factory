import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runDesignSession } from "../../../src/loop/design-session.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { ANSWERS, DECISIONS, DESIGN_CHECKLIST, DOMAIN, QUESTIONS } from "../../support/design-dossier.ts";
import {
  block,
  branchCommits,
  D1_FACTORY,
  designerRun,
  designGates,
  INTEGRATION_BRANCH,
  person,
  PROMPT,
  Q1,
  Q2,
  readText,
  steps,
  verifierRun,
  withFake,
  type SessionOutcome,
  withSessionRepo,
} from "../../support/design-session.ts";
import { DARWIN, PLATFORM_MESSAGE, REQUEST } from "../../support/designer-repo.ts";
import { fakeClaude, git } from "../../support/story-repo.ts";

const ANSWERS_AFTER = [
  "---",
  "format: 1",
  "request: REQ-010",
  "---",
  "## Answers",
  "",
  "### Q-1",
  "Answer: the maintainer",
  "Source: recommended",
  "",
  "### Q-2",
  "Answer: use a queue",
  "Source: typed",
  "",
].join("\n");

function lines(problems: readonly Problem[]): string {
  return problems.map((item) => `${item.code} ${item.message}`).join("\n");
}

/** `expected` appears in `said` in this order, other lines possibly between them. */
function expectInOrder(said: readonly string[], expected: readonly string[]): void {
  let from = 0;
  for (const line of expected) {
    const found = said.indexOf(line, from);
    expect(found, `"${line}" after line ${String(from)} of:\n${said.join("\n")}`).toBeGreaterThanOrEqual(0);
    from = found + 1;
  }
}

describe("REQ-032/S-6 a design session asks, writes the answers, runs the next turn, gates and commits", () => {
  it("REQ-032/S-6/AC-2 two turns, two answers, the gate passes and the amendment is committed on the integration branch", async () => {
    await withSessionRepo(async (repo) => {
      const d2 = { id: "D-2", title: "Store where the maintainer says", by: "user" as const, cites: "CODE-002", question: "Q-1" };
      const d3 = { id: "D-3", title: "Deliver through a queue", by: "user" as const, cites: "CODE-002", question: "Q-2" };
      const fake = await fakeClaude(join(repo.parent, "fake"), [
        designerRun([D1_FACTORY], [Q1, Q2]),
        designerRun([D1_FACTORY, d2, d3], [Q1, Q2]),
        verifierRun(),
      ]);
      const you = person(["", "use a queue"]);

      const outcome = await withFake<SessionOutcome>(fake, () =>
        runDesignSession({ root: repo.root, request: "REQ-010", interactive: true, ask: you.ask, say: you.say, gate: true }),
      );

      if (!DARWIN) {
        expect(outcome.problems.map((item) => item.code)).toEqual(["DESIGN_WRITE_COPY_UNSAFE"]);
        expect(outcome.problems[0]?.message).toContain(PLATFORM_MESSAGE);
        expect(you.asked).toEqual([]);
        expect(await fake.calls()).toEqual([]);
        expect(await designGates(repo.root)).toEqual([]);
        expect(await steps(repo.root, "design_gated")).toEqual([]);
        expect((await steps(repo.root, "design_written")).map((record) => record["result"])).toEqual(["fail"]);
        return;
      }

      expect(outcome.problems, lines(outcome.problems)).toEqual([]);
      expect(you.asked).toEqual([PROMPT, PROMPT]);
      expectInOrder(you.said, [
        "design REQ-010: turn 1 written, 2 blocking questions open",
        `decided without you: D-1 — ${D1_FACTORY.title}`,
        ...block(Q1),
        ...block(Q2),
        "design REQ-010: turn 2 written, 0 blocking questions open",
        "design REQ-010: dossier written, 2 turns",
        "gate design REQ-010: pass",
        "amended REQ-010: 6 files, re-gated design",
        "next: fx design validate REQ-010",
      ]);
      expect(you.said.filter((line) => line.startsWith("decided without you:"))).toEqual([`decided without you: D-1 — ${D1_FACTORY.title}`]);
      // Each block comes right before its question is asked.
      const [first = 0, second = 0] = you.saidAtAsk;
      expect(you.said.slice(Math.max(0, first - 6), first)).toEqual(block(Q1));
      expect(you.said.slice(Math.max(0, second - 6), second)).toEqual(block(Q2));

      expect(await readText(repo.root, ANSWERS)).toBe(ANSWERS_AFTER);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(3);
      const turn2 = (prompts[1] ?? "").split("\n");
      const answer = turn2.findIndex((line) => line.trim() === "Answer: use a queue");
      expect(answer, prompts[1]).toBeGreaterThan(0);
      const begin = turn2.slice(0, answer).findLastIndex((line) => line.startsWith("--- BEGIN"));
      expect(begin, prompts[1]).toBeGreaterThanOrEqual(0);
      expect(turn2.slice(begin, answer).some((line) => line.startsWith("--- END"))).toBe(false);
      expect(turn2.slice(answer).some((line) => line.startsWith("--- END"))).toBe(true);

      const written = await steps(repo.root, "design_written");
      expect(written.map((record) => [record["target"], record["attempt"], record["result"]])).toEqual([
        ["REQ-010", 1, "pass"],
        ["REQ-010", 2, "pass"],
      ]);
      const gated = await steps(repo.root, "design_gated");
      expect(gated.map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "pass"]]);
      expect(gated[0]).not.toHaveProperty("problems");
      const gates = await designGates(repo.root);
      expect(gates.map((record) => [record["target"], record["result"]])).toEqual([["REQ-010", "pass"]]);
      expect(Object.keys((gates[0]?.["fingerprints"] ?? {}) as Record<string, string>)).toContain(ANSWERS);

      expect(await branchCommits(repo.root)).toEqual(["spec(REQ-010): amend"]);
      const committed = (await git(["show", "--name-only", "--format=", INTEGRATION_BRANCH], repo.root)).split("\n");
      for (const path of [REQUEST, DOMAIN, DECISIONS, QUESTIONS, ANSWERS, DESIGN_CHECKLIST, ".factory/state/steps.jsonl", ".factory/state/gates.jsonl"]) {
        expect(committed, path).toContain(path);
      }

      expect(await steps(repo.root, "design_validated")).toEqual([]);
    });
  }, 300_000);
});
