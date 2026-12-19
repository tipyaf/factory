import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../../src/cli/node-fs.ts";
import { gateStatus } from "../../../src/gate/run.ts";
import { validateDesign } from "../../../src/loop/design-validate.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../../../src/state/records.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { readSteps } from "../../../src/state/steps.ts";
import { designReadiness } from "../../../src/story/design.ts";
import { ANSWERS, ANSWERS_TEXT, DECISIONS, DOMAIN, dossierFiles, GATES, QUESTIONS } from "../../support/design-dossier.ts";
import { fx, git, jsonLines, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const NOW = "2026-12-19T10:00:00.000Z";
const PROMPT = 'type "validate" to validate this dossier: ';
const PRESENT = [DOMAIN, DECISIONS, QUESTIONS, ANSWERS];

/** Sets the person's name and passes the design gate of REQ-010. */
async function gated(repo: StoryRepo): Promise<void> {
  await git(["config", "user.name", "Test Person"], repo.root);
  await gate(repo);
}

async function gate(repo: StoryRepo): Promise<void> {
  const result = await fx(["gate", "design", "REQ-010"], repo.root);
  expect(result.code, result.stdout + result.stderr).toBe(0);
}

interface Session {
  readonly events: string[];
  readonly run: () => ReturnType<typeof validateDesign>;
}

/** A call of `validateDesign` by a person at a terminal who types `answer`; `events` holds what reached `say` and `confirm`, in order. */
function session(repo: StoryRepo, answer: string | undefined): Session {
  const events: string[] = [];
  return {
    events,
    run: () =>
      validateDesign({
        root: repo.root,
        request: "REQ-010",
        interactive: true,
        agentRun: false,
        now: NOW,
        say: (line: string) => {
          events.push(`say ${line}`);
        },
        confirm: (prompt: string) => {
          events.push(`confirm ${prompt}`);
          return Promise.resolve(answer);
        },
      }),
  };
}

async function validations(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "design_validated");
}

async function readiness(repo: StoryRepo): Promise<unknown> {
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(repo.root, GATES_FILE))) ?? "");
  const record = (await gateStatus(records, "REQ-010", repo.root, nodeFs))["design"] ?? null;
  return designReadiness({ gate: record, steps: await readSteps(repo.root), request: "REQ-010", present: PRESENT });
}

describe("REQ-032/S-4 a person validates a gated dossier", () => {
  it("REQ-032/S-4/AC-4 any answer but validate declines, and validate after the summary appends one record bound to the gate", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);

      const declined = await session(repo, "yes").run();
      const declinedCodes = declined.problems.map((problem: Problem) => problem.code);
      expect(declinedCodes).toContain("DESIGN_VALIDATE_DECLINED");
      expect(declined.problems.find((problem: Problem) => problem.code === "DESIGN_VALIDATE_DECLINED")?.message).toBe("the dossier was not validated");
      expect(await validations(repo)).toEqual([]);

      const accepted = session(repo, " validate ");
      expect(await accepted.run()).toEqual({ problems: [] });
      const asked = accepted.events.indexOf(`confirm ${PROMPT}`);
      expect(asked, accepted.events.join("\n")).toBeGreaterThan(0);
      expect(accepted.events.filter((event) => event.startsWith("confirm "))).toHaveLength(1);
      expect(accepted.events.indexOf("say design dossier of REQ-010")).toBeGreaterThanOrEqual(0);
      expect(accepted.events.findIndex((event) => event.startsWith("say fingerprint: "))).toBeLessThan(asked);
      expect(accepted.events.slice(0, asked).every((event) => event.startsWith("say "))).toBe(true);

      const records = await validations(repo);
      expect(records).toHaveLength(1);
      const record = records[0] ?? {};
      expect(record["target"]).toBe("REQ-010");
      expect(record["by"]).toBe("Test Person");
      const design = (await jsonLines(repo.root, GATES)).filter((item) => item["stage"] === "design").at(-1);
      expect(record["fingerprints"]).toEqual(design?.["fingerprints"]);
      expect(Object.keys(record).sort()).toEqual(["at", "by", "fingerprints", "level", "step", "target"]);
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-4 a changed dossier is not gated until its gate runs again, and the readiness follows the latest gate", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      expect(await session(repo, "validate").run()).toEqual({ problems: [] });

      await appendFile(join(repo.root, DOMAIN), "Extra note.\n");
      const stale = await session(repo, "validate").run();
      expect(stale.problems.map((problem: Problem) => problem.code)).toEqual(["DESIGN_VALIDATE_NOT_GATED"]);
      expect(await validations(repo)).toHaveLength(1);

      await gate(repo);
      expect(await session(repo, "validate").run()).toEqual({ problems: [] });
      expect(await validations(repo)).toHaveLength(2);
      expect(await readiness(repo)).toEqual({ ready: true });

      await appendFile(join(repo.root, ANSWERS), "One more line.\n");
      expect(await readiness(repo)).toEqual({ ready: false, reason: "not-gated" });
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-4 an answers.md created after the gate is never validated", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      await writeFile(join(repo.root, ANSWERS), ANSWERS_TEXT);
      const result = await session(repo, "validate").run();
      expect(result.problems.map((problem: Problem) => problem.code)).toEqual(["DESIGN_VALIDATE_NOT_GATED"]);
      expect(await validations(repo)).toEqual([]);
    }, dossierFiles(false));
  });
});
