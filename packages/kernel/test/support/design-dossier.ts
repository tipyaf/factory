import { REQ } from "./story-repo.ts";

/** The base dossier of REQ-010 (REQ-032/S-1's Notes), its design checklist and the rule its decision cites. */
export const DOSSIER = `${REQ}/dossier`;
export const REQUEST_FILE = `${REQ}/request.md`;
export const DOMAIN = `${DOSSIER}/domain.md`;
export const DECISIONS = `${DOSSIER}/decisions.md`;
export const QUESTIONS = `${DOSSIER}/questions.md`;
export const ANSWERS = `${DOSSIER}/answers.md`;
export const DESIGN_CHECKLIST = `${REQ}/checklists/design.yaml`;
export const RULE_FILE = ".factory/rules/CODE-002.md";
export const GATES = ".factory/state/gates.jsonl";

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

export const DOMAIN_TEXT = `${[
  ...FRONT,
  "## Actors",
  "A maintainer.",
  "",
  "## Data",
  "The request folder.",
  "",
  "## Business rules",
  "- R-1 — A request has one dossier.",
  "",
  "## Edge cases",
  "A request with no scope.",
  "",
  "## Permissions",
  "Any maintainer.",
  "",
  "## Volumes",
  "One dossier per request.",
].join("\n")}\n`;

export const DECISIONS_TEXT = `${[
  ...FRONT,
  "## Decisions",
  "",
  "### D-1 — Keep one dossier per request",
  "Decided by: factory",
  "Cites: CODE-002",
  "Why: the request is the unit of design.",
  "Question: Q-1",
].join("\n")}\n`;

export const QUESTIONS_TEXT = `${[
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
].join("\n")}\n`;

export const ANSWERS_TEXT = `${[...FRONT, "## Answers", "", "### Q-1", "Answer: the maintainer", "Source: recommended"].join("\n")}\n`;

export const RULE_TEXT = "---\nformat: 1\nid: CODE-002\nkind: default\n---\nChecks report problems as values.\n";

export const CHECKLIST_TEXT = [
  "format: 1",
  "stage: design",
  "target: REQ-010",
  "items:",
  ...(
    [
      ["domain-complete", `${DOMAIN}#business-rules`],
      ["questions-resolved", `${QUESTIONS}#questions`],
      ["decisions-recorded", `${DECISIONS}#decisions`],
      ["request-faithful", `${REQ}/request.md#need`],
      ["rules-respected", `${DECISIONS}#decisions`],
      ["english", `${DOMAIN}#actors`],
    ] as const
  ).flatMap(([id, anchor]) => [`  - id: ${id}`, "    state: covered", `    anchor: ${anchor}`]),
  "",
].join("\n");

/** The `files` of `withStoryRepo` for a repository with the dossier: the rule, the checklist and the four base files (`answers.md` only when `answers` is true). */
export function dossierFiles(answers = true): Record<string, string> {
  return {
    [RULE_FILE]: RULE_TEXT,
    [DESIGN_CHECKLIST]: CHECKLIST_TEXT,
    [DOMAIN]: DOMAIN_TEXT,
    [DECISIONS]: DECISIONS_TEXT,
    [QUESTIONS]: QUESTIONS_TEXT,
    ...(answers ? { [ANSWERS]: ANSWERS_TEXT } : {}),
  };
}
