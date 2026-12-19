import { describe, expect, it } from "vitest";
import { fx, REQ, withStoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const DOSSIER = `${REQ}/dossier`;
const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

/** The domain file, with `rule` as its one business rule (line 12). */
function domain(rule: string): string {
  return [
    ...FRONT,
    "## Actors",
    "A maintainer.",
    "",
    "## Data",
    "The request folder.",
    "",
    "## Business rules",
    rule, // 12
    "",
    "## Edge cases",
    "A request with no scope.",
    "",
    "## Permissions",
    "Any maintainer.",
    "",
    "## Volumes",
    "One dossier per request.",
    "",
  ].join("\n");
}

const RULE_CODE_002 = ["---", "format: 1", "id: CODE-002", "kind: default", "---", "Checks report problems as values.", ""].join("\n");

const BASE: Readonly<Record<string, string>> = {
  ".factory/rules/CODE-002.md": RULE_CODE_002,
  [`${DOSSIER}/domain.md`]: domain("- R-1 — A request has one dossier."),
  [`${DOSSIER}/decisions.md`]: [
    ...FRONT,
    "## Decisions",
    "",
    "### D-1 — Keep one dossier per request",
    "Decided by: factory",
    "Cites: CODE-002",
    "Why: the request is the unit of design.",
    "Question: Q-1",
    "",
  ].join("\n"),
  [`${DOSSIER}/questions.md`]: [
    ...FRONT,
    "## Questions",
    "",
    "### Q-1 — Who validates",
    "Question: Who validates the dossier?",
    "Blocking: no",
    "Blocks: nothing",
    "Recommended: the maintainer",
    "Why: only a person validates",
    "Rules: none",
    "",
  ].join("\n"),
  [`${DOSSIER}/answers.md`]: [...FRONT, "## Answers", "", "### Q-1", "Answer: the maintainer", "Source: recommended", ""].join("\n"),
};

/** Runs `fx spec check` in a story repository holding `files`. */
async function specCheck(files: Readonly<Record<string, string>>): Promise<RunResult> {
  return withStoryRepo((repo) => fx(["spec", "check"], repo.root), files);
}

/** The file count of the last line `<n> problems in <m> files`. */
function fileCount(result: RunResult, problems: number): number {
  const last = result.stdout.trimEnd().split("\n").at(-1) ?? "";
  const match = new RegExp(`^${String(problems)} problems in (\\d+) `).exec(last);
  if (!match) throw new Error(`unexpected last line: ${last}\n${result.stdout}${result.stderr}`);
  return Number(match[1]);
}

describe("REQ-032/S-1 fx spec check reads the dossier of a request folder", () => {
  it("REQ-032/S-1/AC-8 a request with no dossier or a valid one passes, and the dossier's files are counted", async () => {
    const none = await specCheck({ ".factory/rules/CODE-002.md": RULE_CODE_002 });
    expect(none.code, none.stdout + none.stderr).toBe(0);
    const valid = await specCheck(BASE);
    expect(valid.code, valid.stdout + valid.stderr).toBe(0);
    expect(fileCount(valid, 0)).toBe(fileCount(none, 0) + 4);
  }, 120_000);

  it("REQ-032/S-1/AC-8 a dossier with a misnumbered business rule and an unknown file fails", async () => {
    const result = await specCheck({
      ...BASE,
      [`${DOSSIER}/domain.md`]: domain("- R-2 — x"),
      [`${DOSSIER}/notes.md`]: "Some notes.\n",
    });
    expect(result.code, result.stdout + result.stderr).toBe(1);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines).toContain(
      ".factory/requests/REQ-010/dossier/domain.md:12 DOSSIER_BUSINESS_RULE a business rule must read `- R-<n> — <text>` with the next number (R-1)",
    );
    expect(lines).toContain(".factory/requests/REQ-010/dossier/notes.md:1 DOSSIER_FILE_UNKNOWN dossier/notes.md is not a dossier file");
    expect(lines.at(-1)).toMatch(/^2 problems in /);
  }, 120_000);
});
