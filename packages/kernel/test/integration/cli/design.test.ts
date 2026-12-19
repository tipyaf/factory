import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GATES } from "../../support/design-dossier.ts";
import { exists, withDesignerRepo } from "../../support/designer-repo.ts";
import { fx, jsonLines, STEPS } from "../../support/story-repo.ts";

const SESSION_USAGE = /^\s*fx design <REQ-nnn> \[--no-gate\]\s*$/m;
const VALIDATE_USAGE = /^\s*fx design validate <REQ-nnn>\s*$/m;
const REFUSAL = "DESIGN_NOT_INTERACTIVE fx design needs a terminal on stdin and stdout";

describe("REQ-032/S-6 fx design", () => {
  it("REQ-032/S-6/AC-6 a missing, malformed or unknown argument is a usage error naming both forms, and fx help lists design", async () => {
    await withDesignerRepo(async (repo) => {
      for (const args of [["design"], ["design", "REQ-010/S-1"], ["design", "REQ-010", "--bogus"]]) {
        const result = await fx(args, repo.root);
        expect(result.code, `${args.join(" ")}: ${result.stdout}${result.stderr}`).toBe(2);
        expect(result.stderr, args.join(" ")).toMatch(SESSION_USAGE);
        expect(result.stderr, args.join(" ")).toMatch(VALIDATE_USAGE);
      }
      const help = await fx(["help"], repo.root);
      expect(help.stdout + help.stderr).toMatch(/^ {2}design /m);
    });
  });

  it("REQ-032/S-6/AC-6 without a terminal the command refuses, prints only the problem, and starts nothing", async () => {
    await withDesignerRepo(async (repo) => {
      const json = await fx(["--json", "design", "REQ-010"], repo.root);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      const document = JSON.parse(json.stdout) as { problems: { code: string }[] };
      expect(document.problems.map((problem) => problem.code)).toEqual(["DESIGN_NOT_INTERACTIVE"]);

      const plain = await fx(["design", "REQ-010"], repo.root);
      expect(plain.code, plain.stdout + plain.stderr).toBe(1);
      expect(plain.stdout.split("\n").filter((line) => line !== "")).toEqual([REFUSAL]);

      expect(await exists(repo.worktree)).toBe(false);
      expect(await exists(join(repo.parent, "demo.worktrees"))).toBe(false);
      for (const file of [STEPS, GATES, ".factory/state/runs.jsonl"]) expect(await jsonLines(repo.root, file), file).toEqual([]);
    });
  });
});
