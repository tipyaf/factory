import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dossierFiles } from "../../support/design-dossier.ts";
import { AGENT_FILES, exists, withDesignerRepo } from "../../support/designer-repo.ts";
import { ACTOR_MISSING, fakeClaude, fx, jsonLines, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const NOT_INTERACTIVE = "DESIGN_VALIDATE_NOT_INTERACTIVE fx design validate needs a terminal on stdin and stdout";
const USAGE_LINE = /^\s*fx design validate <REQ-nnn>\s*$/m;

async function gated(repo: StoryRepo): Promise<void> {
  const gate = await fx(["gate", "design", "REQ-010"], repo.root);
  expect(gate.code, gate.stdout + gate.stderr).toBe(0);
}

async function validations(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "design_validated");
}

describe("REQ-032/S-4 fx design validate", () => {
  it("REQ-032/S-4/AC-5 the real command refuses without a terminal and inside an agent run, and records nothing", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);

      const piped = await fx(["design", "validate", "REQ-010"], repo.root);
      expect(piped.code, piped.stdout + piped.stderr).toBe(1);
      expect(piped.stdout.split("\n").filter((line) => line !== "")).toEqual([NOT_INTERACTIVE]);

      for (const value of ["1", ""]) {
        const agent = await fx(["design", "validate", "REQ-010"], repo.root, { FX_AGENT_RUN: value });
        expect(agent.code, `FX_AGENT_RUN=${value}: ${agent.stdout}${agent.stderr}`).toBe(1);
        const marker = agent.stdout.indexOf("DESIGN_VALIDATE_AGENT");
        expect(marker, `FX_AGENT_RUN=${value}`).toBeGreaterThanOrEqual(0);
        expect(agent.stdout.indexOf("DESIGN_VALIDATE_NOT_INTERACTIVE")).toBeGreaterThan(marker);
      }

      const json = await fx(["--json", "design", "validate", "REQ-010"], repo.root);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      const document = JSON.parse(json.stdout) as { validated: unknown; target: unknown; problems: { code: string }[] };
      expect(document.validated).toBe(false);
      expect(document.target).toBe("REQ-010");
      expect(document.problems.map((problem) => problem.code)).toContain("DESIGN_VALIDATE_NOT_INTERACTIVE");
      expect(document).not.toHaveProperty("by");

      expect(await validations(repo)).toEqual([]);
    }, dossierFiles());
  });

  it("REQ-032/S-4/AC-5 a missing, malformed or extra argument is a usage error, and fx help lists design", async () => {
    await withStoryRepo(async (repo) => {
      await gated(repo);
      for (const args of [["design", "validate"], ["design", "validate", "REQ-010/S-1"], ["design", "validate", "REQ-010", "extra"]]) {
        const result = await fx(args, repo.root);
        expect(result.code, `${args.join(" ")}: ${result.stdout}${result.stderr}`).toBe(2);
        expect(result.stdout + result.stderr, args.join(" ")).toMatch(USAGE_LINE);
      }
      expect(await validations(repo)).toEqual([]);
      const help = await fx(["help"], repo.root);
      expect(help.stdout + help.stderr).toMatch(/^ {2}design /m);
    }, dossierFiles());
  });
});

describe("REQ-056/S-4 fx design needs an actor for its gate", () => {
  it("REQ-056/S-4/AC-4 the session is refused without an actor before the terminal check; --no-gate and validate are not", async () => {
    await withDesignerRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.parent, "fake"), [{ write: AGENT_FILES }]);
      const env = { ...fake.env, FX_ACTOR: "" };

      const plain = await fx(["design", "REQ-010"], repo.root, env);
      expect(plain.code, plain.stdout + plain.stderr).toBe(1);
      expect(plain.stdout.split("\n").filter((line) => line !== "")).toEqual([`${ACTOR_MISSING.code} ${ACTOR_MISSING.message}`]);
      expect(plain.stdout + plain.stderr).not.toContain("DESIGN_NOT_INTERACTIVE");

      for (const args of [["design", "REQ-010", "--json"], ["--json", "design", "REQ-010"]]) {
        const json = await fx(args, repo.root, env);
        expect(json.code, json.stdout + json.stderr).toBe(1);
        expect(JSON.parse(json.stdout), args.join(" ")).toEqual({ problems: [ACTOR_MISSING] });
      }

      const ungated = await fx(["design", "REQ-010", "--no-gate"], repo.root, env);
      expect(ungated.code, ungated.stdout + ungated.stderr).toBe(1);
      expect(ungated.stdout).toContain("DESIGN_NOT_INTERACTIVE");
      expect(ungated.stdout + ungated.stderr).not.toContain("ACTOR_MISSING");

      const validate = await fx(["design", "validate", "REQ-010"], repo.root, env);
      expect(validate.stdout).toContain("DESIGN_VALIDATE_NOT_INTERACTIVE");
      expect(validate.stdout + validate.stderr).not.toContain("ACTOR_MISSING");

      expect(await fake.calls()).toEqual([]);
      expect(await exists(repo.worktree)).toBe(false);
      expect(await jsonLines(repo.root, STEPS)).toEqual([]);
    });
  });
});
