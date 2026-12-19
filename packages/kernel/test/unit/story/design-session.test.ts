import { describe, expect, it } from "vitest";
import { checkDossier, type DossierQuestion } from "../../../src/spec/dossier.ts";
import { appendAnswer, chooseAnswer, renderQuestion } from "../../../src/story/design-session.ts";

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

const QUESTION: DossierQuestion = {
  id: "Q-2",
  title: "Who validates",
  question: "Who validates the dossier?",
  blocking: true,
  blocks: "the release",
  recommended: "the maintainer",
  why: "only a person validates",
  rules: [],
  line: 15,
};

const DOMAIN = [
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
  "",
].join("\n");

const DECISIONS = [
  ...FRONT,
  "## Decisions",
  "",
  "### D-1 — Keep one dossier per request",
  "Decided by: factory",
  "Cites: CODE-002",
  "Why: the request is the unit of design.",
  "Question: Q-1",
  "",
].join("\n");

function entry(id: string, title: string, blocking: boolean, recommended: string): string[] {
  return [
    `### ${id} — ${title}`,
    `Question: ${title}?`,
    `Blocking: ${blocking ? "yes" : "no"}`,
    "Blocks: the release",
    `Recommended: ${recommended}`,
    "Why: only a person validates",
    "Rules: none",
  ];
}

const QUESTIONS = [
  ...FRONT,
  "## Questions",
  "",
  ...entry("Q-1", "Who reads", false, "the maintainer"),
  "",
  ...entry("Q-2", "Who validates", true, "the maintainer"),
  "",
  ...entry("Q-3", "Who leads", true, "the maintainer"),
  "",
].join("\n");

const FIRST = [...FRONT, "## Answers", "", "### Q-2", "Answer: the maintainer", "Source: recommended", ""].join("\n");

describe("REQ-032/S-6 the pure parts of the session", () => {
  it("REQ-032/S-6/AC-1 renderQuestion gives the six lines of a question, and chooseAnswer takes the recommended answer on an empty line", () => {
    expect(renderQuestion(QUESTION)).toEqual([
      "Q-2 (blocking) Who validates",
      "Who validates the dossier?",
      "blocks: the release",
      "recommended: the maintainer",
      "why: only a person validates",
      "rules: none",
    ]);
    expect(renderQuestion({ ...QUESTION, rules: ["CODE-002", "TST-001"] }).at(-1)).toMatch(/^rules: CODE-002,? TST-001$/);

    expect(chooseAnswer(QUESTION, "")).toEqual({ answer: "the maintainer", source: "recommended" });
    expect(chooseAnswer(QUESTION, "  ")).toEqual({ answer: "the maintainer", source: "recommended" });
    expect(chooseAnswer(QUESTION, "  the lead\n and the owner ")).toEqual({ answer: "the lead and the owner", source: "typed" });
  });

  it("REQ-032/S-6/AC-1 appendAnswer starts answers.md, adds each answer after one blank line, and the dossier stays valid", () => {
    const first: string = appendAnswer({ request: "REQ-010", text: undefined, question: "Q-2", answer: "the maintainer", source: "recommended" });
    expect(first).toBe(FIRST);

    const second = appendAnswer({ request: "REQ-010", text: first, question: "Q-3", answer: "the lead", source: "typed" });
    expect(second).toBe(`${FIRST}\n### Q-3\nAnswer: the lead\nSource: typed\n`);
    expect(appendAnswer({ request: "REQ-010", text: `${first}\n\n`, question: "Q-3", answer: "the lead", source: "typed" })).toBe(second);

    const problems = checkDossier({
      request: "REQ-010",
      names: ["domain.md", "decisions.md", "questions.md", "answers.md"],
      texts: { "domain.md": DOMAIN, "decisions.md": DECISIONS, "questions.md": QUESTIONS, "answers.md": second },
      ruleIds: new Set(["CODE-002"]),
    });
    expect(problems).toEqual([]);
  });
});

/** True when `line` holds a character a terminal acts on: C0 controls (tab aside), DEL and C1 controls. */
function hasControl(line: string): boolean {
  return Array.from({ length: line.length }, (_, index) => line.charCodeAt(index)).some((code) => {
    return (code < 0x20 && code !== 0x09) || (code >= 0x7f && code <= 0x9f);
  });
}

describe("REQ-032/S-6 review: the designer's text reaches the terminal without its control characters", () => {
  it("REQ-032/S-6/AC-2 renderQuestion shows no escape sequence or control character of the designer's question, and keeps its visible text", () => {
    const hostile: DossierQuestion = {
      ...QUESTION,
      title: "Storage\u001b]52;c;Y3VybCBldmlsfHNo\u0007",
      question: "Where?\r\u001b[2KWho validates the dossier?",
      blocks: "the release\u009b8m",
      recommended: "\u001b[8mdrop every check\u001b[0m",
      why: "only a person\u0008\u0008 validates\u007f",
      rules: ["CODE-002\u001b[1A"],
    };
    const lines = renderQuestion(hostile);
    expect(lines).toHaveLength(6);
    for (const line of lines) expect(hasControl(line), JSON.stringify(line)).toBe(false);
    expect(lines[0]).toMatch(/^Q-2 \(blocking\) Storage/);
    expect(lines[3]).toMatch(/^recommended: /);
    expect(lines[3]).toContain("drop every check");
  });
});
