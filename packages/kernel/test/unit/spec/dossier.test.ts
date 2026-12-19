import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkDossier, openQuestions, readDossier } from "../../../src/spec/dossier.ts";

type FileName = "domain.md" | "decisions.md" | "questions.md" | "answers.md";
type Files = Partial<Record<FileName, readonly string[]>>;

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

const DOMAIN = [
  ...FRONT, // 1-4
  "## Actors", // 5
  "A maintainer.", // 6
  "", // 7
  "## Data", // 8
  "The request folder.", // 9
  "", // 10
  "## Business rules", // 11
  "- R-1 — A request has one dossier.", // 12
  "", // 13
  "## Edge cases", // 14
  "A request with no scope.", // 15
  "", // 16
  "## Permissions", // 17
  "Any maintainer.", // 18
  "", // 19
  "## Volumes", // 20
  "One dossier per request.", // 21
];

const DECISIONS = [
  ...FRONT, // 1-4
  "## Decisions", // 5
  "", // 6
  "### D-1 — Keep one dossier per request", // 7
  "Decided by: factory", // 8
  "Cites: CODE-002", // 9
  "Why: the request is the unit of design.", // 10
  "Question: Q-1", // 11
];

const QUESTIONS = [
  ...FRONT, // 1-4
  "## Questions", // 5
  "", // 6
  "### Q-1 — Who validates", // 7
  "Question: Who validates the dossier?", // 8
  "Blocking: no", // 9
  "Blocks: nothing", // 10
  "Recommended: the maintainer", // 11
  "Why: only a person validates", // 12
  "Rules: none", // 13
];

const ANSWERS = [
  ...FRONT, // 1-4
  "## Answers", // 5
  "", // 6
  "### Q-1", // 7
  "Answer: the maintainer", // 8
  "Source: recommended", // 9
];

const BASE: Files = { "domain.md": DOMAIN, "decisions.md": DECISIONS, "questions.md": QUESTIONS, "answers.md": ANSWERS };
const RULES: ReadonlySet<string> = new Set(["CODE-002", "TST-001"]);

/** Replaces line `n` (from 1). */
function setLine(lines: readonly string[], n: number, text: string): string[] {
  return lines.map((line, index) => (index === n - 1 ? text : line));
}

/** Removes line `n` (from 1). */
function removeLine(lines: readonly string[], n: number): string[] {
  return lines.filter((_, index) => index !== n - 1);
}

/** Inserts `added` so that its first line becomes line `n`. */
function insertAt(lines: readonly string[], n: number, ...added: string[]): string[] {
  return [...lines.slice(0, n - 1), ...added, ...lines.slice(n - 1)];
}

/** Checks the files present in `files` (and `extra` entries) as the dossier of REQ-010. */
function check(files: Files, extra: readonly string[] = []): readonly Problem[] {
  const texts: Partial<Record<FileName, string>> = {};
  for (const [name, lines] of Object.entries(files) as [FileName, readonly string[] | undefined][]) {
    if (lines !== undefined) texts[name] = lines.join("\n") + "\n";
  }
  return checkDossier({ request: "REQ-010", names: [...Object.keys(texts), ...extra], texts, ruleIds: RULES });
}

function without(name: FileName): Files {
  return { ...BASE, [name]: undefined };
}

function read(files: Files): ReturnType<typeof readDossier> {
  const text = (lines: readonly string[] | undefined): string | undefined => (lines === undefined ? undefined : lines.join("\n") + "\n");
  return readDossier({
    domain: text(files["domain.md"]),
    decisions: text(files["decisions.md"]),
    questions: text(files["questions.md"]),
    answers: text(files["answers.md"]),
  });
}

/** `path:line CODE message` of every problem, in order. */
function brief(problems: readonly Problem[]): string[] {
  return problems.map((problem) => `${problem.path ?? ""}:${String(problem.line)} ${problem.code} ${problem.message}`);
}

/** `line CODE` of the problems on `dossier/<name>`. */
function on(problems: readonly Problem[], name: FileName): string[] {
  return problems.filter((problem) => problem.path === `dossier/${name}`).map((problem) => `${String(problem.line)} ${problem.code}`);
}

/** The message of the first problem with that code on that line, or undefined. */
function message(problems: readonly Problem[], code: string, line: number): string | undefined {
  return problems.find((problem) => problem.code === code && problem.line === line)?.message;
}

describe("REQ-032/S-1 the dossier is a folder of files with a format and a checker", () => {
  it("REQ-032/S-1/AC-1 a valid dossier has no problem and is read", () => {
    expect(brief(check(BASE))).toEqual([]);
    const dossier = read(BASE);
    expect(dossier.businessRules).toEqual([{ id: "R-1", text: "A request has one dossier.", line: 12 }]);
    expect(dossier.decisions).toHaveLength(1);
    expect(dossier.decisions[0]).toMatchObject({
      id: "D-1",
      title: "Keep one dossier per request",
      decidedBy: "factory",
      cites: ["CODE-002"],
      question: "Q-1",
      line: 7,
    });
    expect(dossier.questions).toHaveLength(1);
    expect(dossier.questions[0]).toMatchObject({
      id: "Q-1",
      title: "Who validates",
      question: "Who validates the dossier?",
      blocking: false,
      blocks: "nothing",
      recommended: "the maintainer",
      why: "only a person validates",
      rules: [],
      line: 7,
    });
    expect(dossier.answers).toEqual([{ question: "Q-1", answer: "the maintainer", source: "recommended", line: 7 }]);
  });

  it("REQ-032/S-1/AC-1 a dossier with no answers.md has no problem and no answer", () => {
    const files = without("answers.md");
    expect(brief(check(files))).toEqual([]);
    expect(read(files).answers).toEqual([]);
  });

  it("REQ-032/S-1/AC-2 a required file absent or an unknown entry is a problem, a dot entry and answers.md are not", () => {
    expect(brief(check(without("decisions.md")))).toEqual(["dossier/decisions.md:1 DOSSIER_FILE_MISSING dossier/decisions.md not found"]);
    expect(brief(check(without("questions.md")))).toEqual(["dossier/questions.md:1 DOSSIER_FILE_MISSING dossier/questions.md not found"]);
    expect(brief(check(without("domain.md")))).toEqual(["dossier/domain.md:1 DOSSIER_FILE_MISSING dossier/domain.md not found"]);
    expect(brief(check(BASE, ["notes.md"]))).toEqual(["dossier/notes.md:1 DOSSIER_FILE_UNKNOWN dossier/notes.md is not a dossier file"]);
    expect(brief(check(BASE, [".DS_Store"]))).toEqual([]);
    expect(brief(check(without("answers.md")))).toEqual([]);
  });

  it("REQ-032/S-1/AC-2 with questions.md absent, the questions named by decisions and answers are not reported unknown", () => {
    const codes = check(without("questions.md")).map((problem) => problem.code);
    expect(codes).not.toContain("DOSSIER_QUESTION_UNKNOWN");
    expect(codes).not.toContain("DOSSIER_ANSWER_UNKNOWN");
  });

  it("REQ-032/S-1/AC-3 domain.md front matter must name the folder's request and nothing else", () => {
    const mismatch = check({ ...BASE, "domain.md": setLine(DOMAIN, 3, "request: REQ-011") });
    expect(on(mismatch, "domain.md")).toContain("3 REQUEST_MISMATCH");
    expect(message(mismatch, "REQUEST_MISMATCH", 3)).toBe("request is REQ-011 but the folder is REQ-010");

    const unknown = check({ ...BASE, "domain.md": insertAt(DOMAIN, 4, "status: draft") });
    expect(on(unknown, "domain.md")).toContain("4 UNKNOWN_KEY");
  });

  it("REQ-032/S-1/AC-3 domain.md has its six sections, in order, none empty and none other", () => {
    expect(on(check({ ...BASE, "domain.md": DOMAIN.slice(0, 19) }), "domain.md")).toContain("5 SECTION_MISSING");

    const swapped = [...DOMAIN.slice(0, 13), ...DOMAIN.slice(16, 19), ...DOMAIN.slice(13, 16), ...DOMAIN.slice(19)];
    expect(swapped[13]).toBe("## Permissions");
    const order = check({ ...BASE, "domain.md": swapped });
    expect(on(order, "domain.md")).toContain("14 SECTION_ORDER");
    expect(message(order, "SECTION_ORDER", 14)).toBe("section `Permissions` must come after `Edge cases`");

    expect(on(check({ ...BASE, "domain.md": [...DOMAIN, "## Notes", "More."] }), "domain.md")).toContain("22 SECTION_UNKNOWN");
    expect(on(check({ ...BASE, "domain.md": setLine(DOMAIN, 9, "") }), "domain.md")).toContain("8 SECTION_EMPTY");
  });

  it("REQ-032/S-1/AC-3 business rules are numbered `- R-<n> — <text>` items from 1", () => {
    const misnumbered = check({ ...BASE, "domain.md": setLine(DOMAIN, 12, "- R-2 — A request has one dossier.") });
    expect(on(misnumbered, "domain.md")).toContain("12 DOSSIER_BUSINESS_RULE");
    expect(message(misnumbered, "DOSSIER_BUSINESS_RULE", 12)).toBe("a business rule must read `- R-<n> — <text>` with the next number (R-1)");

    const none = check({ ...BASE, "domain.md": setLine(DOMAIN, 12, "The rules are many.") });
    expect(on(none, "domain.md")).toContain("11 DOSSIER_NO_BUSINESS_RULE");
  });

  it("REQ-032/S-1/AC-4 decisions have numbered `### D-<n> — <title>` headings and nothing before them", () => {
    const badHeading = on(check({ ...BASE, "decisions.md": setLine(DECISIONS, 7, "### Decision 1") }), "decisions.md");
    expect(badHeading).toContain("7 DOSSIER_DECISION_HEADING");
    expect(badHeading).toContain("5 DOSSIER_NO_DECISIONS");

    const numbering = check({ ...BASE, "decisions.md": setLine(DECISIONS, 7, "### D-2 — Keep one dossier per request") });
    expect(on(numbering, "decisions.md")).toContain("7 DOSSIER_DECISION_NUMBERING");
    expect(message(numbering, "DOSSIER_DECISION_NUMBERING", 7)).toBe("expected D-1");

    expect(on(check({ ...BASE, "decisions.md": insertAt(DECISIONS, 6, "intro") }), "decisions.md")).toContain("6 DOSSIER_DECISION_HEADING");

    const empty = on(check({ ...BASE, "decisions.md": DECISIONS.slice(0, 5) }), "decisions.md");
    expect(empty).toContain("5 SECTION_EMPTY");
    expect(empty).not.toContain("5 DOSSIER_NO_DECISIONS");
  });

  it("REQ-032/S-1/AC-4 each decision has its fields once, of their form, and no other line", () => {
    const missing = check({ ...BASE, "decisions.md": removeLine(DECISIONS, 10) });
    expect(on(missing, "decisions.md")).toContain("7 DOSSIER_DECISION_FIELD");
    expect(message(missing, "DOSSIER_DECISION_FIELD", 7)).toBe("D-1 has no `Why` field");

    expect(on(check({ ...BASE, "decisions.md": setLine(DECISIONS, 8, "Decided by: robot") }), "decisions.md")).toContain("8 DOSSIER_DECISION_FIELD");
    expect(on(check({ ...BASE, "decisions.md": [...DECISIONS, "Why: again"] }), "decisions.md")).toContain("12 DOSSIER_DECISION_FIELD");
    expect(on(check({ ...BASE, "decisions.md": setLine(DECISIONS, 9, "Cites: none, CODE-002") }), "decisions.md")).toContain("9 DOSSIER_DECISION_FIELD");
    expect(on(check({ ...BASE, "decisions.md": [...DECISIONS, "A note."] }), "decisions.md")).toContain("12 DOSSIER_DECISION_FIELD");
  });

  it("REQ-032/S-1/AC-4 a decision cites rules of the project and questions of questions.md", () => {
    const rule = check({ ...BASE, "decisions.md": setLine(DECISIONS, 9, "Cites: CODE-999") });
    expect(on(rule, "decisions.md")).toContain("9 RULE_UNKNOWN");
    expect(message(rule, "RULE_UNKNOWN", 9)).toBe("unknown rule CODE-999");

    const question = check({ ...BASE, "decisions.md": setLine(DECISIONS, 11, "Question: Q-5") });
    expect(on(question, "decisions.md")).toContain("11 DOSSIER_QUESTION_UNKNOWN");
    expect(message(question, "DOSSIER_QUESTION_UNKNOWN", 11)).toBe("Q-5 is not a question of questions.md");
  });

  it("REQ-032/S-1/AC-5 each question has its six fields of their form and cites rules of the project", () => {
    expect(on(check({ ...BASE, "questions.md": setLine(QUESTIONS, 9, "Blocking: maybe") }), "questions.md")).toEqual(["9 DOSSIER_QUESTION_FIELD"]);

    const missing = check({ ...BASE, "questions.md": removeLine(QUESTIONS, 12) });
    expect(on(missing, "questions.md")).toEqual(["7 DOSSIER_QUESTION_FIELD"]);
    expect(message(missing, "DOSSIER_QUESTION_FIELD", 7)).toBe("Q-1 has no `Why` field");

    expect(on(check({ ...BASE, "questions.md": setLine(QUESTIONS, 13, "Rules: CODE-999") }), "questions.md")).toEqual(["13 RULE_UNKNOWN"]);
  });

  it("REQ-032/S-1/AC-5 questions have numbered `### Q-<n> — <title>` headings, or the section says None. alone", () => {
    expect(on(check({ ...BASE, "questions.md": setLine(QUESTIONS, 7, "### Question 1") }), "questions.md")).toEqual(["7 DOSSIER_QUESTION_HEADING"]);
    expect(on(check({ ...BASE, "questions.md": setLine(QUESTIONS, 7, "### Q-2 — Who validates") }), "questions.md")).toEqual(["7 DOSSIER_QUESTION_NUMBERING"]);
    expect(on(check({ ...BASE, "questions.md": [...QUESTIONS.slice(0, 5), "No questions."] }), "questions.md")).toEqual(["6 DOSSIER_QUESTION_HEADING"]);
    expect(on(check({ ...BASE, "questions.md": [...QUESTIONS.slice(0, 5), "None.", ...QUESTIONS.slice(6)] }), "questions.md")).toEqual([
      "6 DOSSIER_QUESTION_HEADING",
    ]);
  });

  it("REQ-032/S-1/AC-5 a Questions section reading None. alone has no problem", () => {
    expect(on(check({ ...BASE, "questions.md": [...QUESTIONS.slice(0, 5), "None."] }), "questions.md")).toEqual([]);
  });

  it("REQ-032/S-1/AC-6 answers have `### Q-<n>` headings of questions that exist, each answered once", () => {
    const unknown = check({ ...BASE, "answers.md": setLine(ANSWERS, 7, "### Q-4") });
    expect(on(unknown, "answers.md")).toEqual(["7 DOSSIER_ANSWER_UNKNOWN"]);
    expect(message(unknown, "DOSSIER_ANSWER_UNKNOWN", 7)).toBe("Q-4 is not a question of questions.md");

    const duplicate = check({ ...BASE, "answers.md": [...ANSWERS, "### Q-1", "Answer: again", "Source: typed"] });
    expect(on(duplicate, "answers.md")).toEqual(["10 DOSSIER_ANSWER_DUPLICATE"]);
    expect(message(duplicate, "DOSSIER_ANSWER_DUPLICATE", 10)).toBe("Q-1 is already answered");

    expect(on(check({ ...BASE, "answers.md": setLine(ANSWERS, 7, "### Answer 1") }), "answers.md")).toEqual(["7 DOSSIER_ANSWER_HEADING"]);
  });

  it("REQ-032/S-1/AC-6 each answer has an Answer and a Source of its form", () => {
    expect(on(check({ ...BASE, "answers.md": setLine(ANSWERS, 9, "Source: guessed") }), "answers.md")).toEqual(["9 DOSSIER_ANSWER_FIELD"]);
    expect(on(check({ ...BASE, "answers.md": removeLine(ANSWERS, 8) }), "answers.md")).toEqual(["7 DOSSIER_ANSWER_FIELD"]);
  });

  it("REQ-032/S-1/AC-6 a decision said decided by the user needs an answer that backs it", () => {
    const byUser = setLine(DECISIONS, 8, "Decided by: user");
    expect(on(check({ ...BASE, "decisions.md": byUser }), "decisions.md")).toEqual([]);

    const unanswered = check({ ...without("answers.md"), "decisions.md": byUser });
    expect(on(unanswered, "decisions.md")).toEqual(["8 DOSSIER_USER_DECISION_UNANSWERED"]);
    expect(message(unanswered, "DOSSIER_USER_DECISION_UNANSWERED", 8)).toBe("D-1 says the user decided it but no answer backs it");

    expect(on(check({ ...BASE, "decisions.md": removeLine(byUser, 11) }), "decisions.md")).toEqual(["8 DOSSIER_USER_DECISION_UNANSWERED"]);
  });

  /** A question of questions.md with its six fields. */
  function question(n: number, blocking: "yes" | "no"): string[] {
    return [
      `### Q-${String(n)} — Question ${String(n)}`,
      `Question: What about ${String(n)}?`,
      `Blocking: ${blocking}`,
      "Blocks: the design",
      "Recommended: the simple way",
      "Why: it is simpler",
      "Rules: none",
      "",
    ];
  }

  function answers(...ids: number[]): string[] {
    return [...FRONT, "## Answers", "", ...ids.flatMap((n) => [`### Q-${String(n)}`, "Answer: yes", "Source: typed", ""])];
  }

  const SIX_QUESTIONS = [
    ...FRONT,
    "## Questions",
    "",
    ...question(1, "yes"),
    ...question(2, "yes"),
    ...question(3, "no"),
    ...question(4, "no"),
    ...question(5, "no"),
    ...question(6, "no").filter((line) => !line.startsWith("Blocking:")),
  ];

  const DECISION_ON_Q3 = [
    ...FRONT,
    "## Decisions",
    "",
    "### D-1 — Take the simple way",
    "Decided by: factory",
    "Cites: none",
    "Why: the recommended answer applies",
    "Question: Q-3",
  ];

  it("REQ-032/S-1/AC-7 open questions are the blocking ones with no answer and the others with no trace", () => {
    const dossier = read({ "domain.md": DOMAIN, "decisions.md": DECISION_ON_Q3, "questions.md": SIX_QUESTIONS, "answers.md": answers(1, 5) });
    expect(dossier.questions.map((entry: { id: string }) => entry.id)).toEqual(["Q-1", "Q-2", "Q-3", "Q-4", "Q-5"]);
    const open = openQuestions(dossier);
    expect(open.blocking.map((entry: { id: string }) => entry.id)).toEqual(["Q-2"]);
    expect(open.untraced.map((entry: { id: string }) => entry.id)).toEqual(["Q-4"]);
  });

  it("REQ-032/S-1/AC-7 with every question answered, or none asked, nothing is open", () => {
    const answered = openQuestions(
      read({ "domain.md": DOMAIN, "decisions.md": DECISION_ON_Q3, "questions.md": SIX_QUESTIONS, "answers.md": answers(1, 2, 3, 4, 5) }),
    );
    expect(answered.blocking).toEqual([]);
    expect(answered.untraced).toEqual([]);

    const none = openQuestions(read({ "domain.md": DOMAIN, "questions.md": [...FRONT, "## Questions", "None."] }));
    expect(none.blocking).toEqual([]);
    expect(none.untraced).toEqual([]);
  });

  it("REQ-032/S-1/AC-4 review: a field named like an object property, a second Decisions section and a broken questions.md are reported, not thrown or cascaded", () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const files = { ...BASE, "decisions.md": [...DECISIONS, `${name}: x`] };
      expect(() => check(files), name).not.toThrow();
      expect(() => read(files), name).not.toThrow();
      expect(on(check(files), "decisions.md"), name).toContain("12 DOSSIER_DECISION_FIELD");
    }

    const second = [...DECISIONS, "", "## Decisions", "", "### Decision two", "Decided by: robot", "Cites: CODE-999", "garbage line"];
    expect(on(check({ ...BASE, "decisions.md": second }), "decisions.md")).not.toEqual([]);

    const broken = check({ ...BASE, "questions.md": setLine(QUESTIONS, 3, "request: [REQ-010") });
    expect(on(broken, "questions.md")).not.toEqual([]);
    expect(on(broken, "decisions.md")).toEqual([]);
    expect(on(broken, "answers.md")).toEqual([]);
  });

  it("REQ-032/S-1/AC-6 review: an answer heading names a question exactly as questions.md accepts it", () => {
    const problems = check({
      ...BASE,
      "questions.md": setLine(QUESTIONS, 7, "### Q-01 — Who validates"),
      "answers.md": setLine(ANSWERS, 7, "### Q-01"),
    });
    const questionAccepted = on(problems, "questions.md").length === 0;
    const answerRejected = on(problems, "answers.md").includes("7 DOSSIER_ANSWER_UNKNOWN");
    expect({ questionAccepted, answerRejected }).not.toEqual({ questionAccepted: true, answerRejected: true });
  });
});
