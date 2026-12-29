import { describe, expect, it } from "vitest";
import type { Stage } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { notesAddition } from "../../../src/story/notes-lines.ts";
import { correctionClass, refusedFamilies, roundsLeft } from "../../../src/story/spec-correct.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const REQUEST = "REQ-010";
const REQUEST_FILE = ".factory/requests/REQ-010/request.md";
const STORY_FILE = ".factory/requests/REQ-010/stories/S-1.md";
const SECURITY_LINE = "No security item: it changes one page only.";
const NO_PROBE_LINE = "No probe: it changes one page only.";
const PROBE_LINE = "**Probe**: probe.md";
const CITED_LINE = "**Items this request cites**: SEC-001";

type Owner = "writer" | "person" | "none";

function found(code: string, message: string, path = REQUEST_FILE): Problem {
  return { code, message, line: 1, path };
}

/** A refusal of the verifier: on the story for its two items, else on `request.md`. */
function refused(item: string): Problem {
  return found("VERIFIER_REFUSED", `${item}: it is not enough`, item === "ac-verifiable" || item === "behaviour-described" ? STORY_FILE : REQUEST_FILE);
}

/** A problem of the kernel that names no file. */
function bare(code: string): Problem {
  return { code, message: "the run was refused", line: 1 };
}

const AC_VERIFIABLE = refused("ac-verifiable");
const NEED_DESCRIBED = refused("need-described");
const PROBE_FILE = found("PROBE_FILE_MISSING", "`Probe: probe.md` must name a file of the request folder");
const NO_VERDICT = found("VERDICT_INVALID", "the verifier wrote no verdict", ".fx/verdict.yaml");
const UNKNOWN = found("NOT_A_KNOWN_CODE", "something else");

interface Facts {
  readonly recordedFor?: Stage;
  readonly judged?: boolean;
  readonly own?: readonly string[];
  /** The lines of `Notes` a person wrote. */
  readonly persons?: readonly string[];
  readonly written?: boolean;
  readonly answered?: boolean;
}

/** The class of `problems` when the specs stage, judged by the verifier, of a request the writer wrote is corrected. */
function owner(problems: readonly Problem[], { recordedFor = "specs", judged = true, own = [], persons = [], written = true, answered = false }: Facts = {}): Owner {
  const input = { stage: "specs" as const, problems: problems.map((problem) => ({ stage: recordedFor, problem })), judged, own, persons, written, answered };
  return correctionClass(input);
}

function expectOwners(cases: readonly (readonly [string, Owner, readonly Problem[], Facts?])[]): void {
  for (const [name, expected, problems, facts] of cases) expect.soft(owner(problems, facts), name).toBe(expected);
}

describe("REQ-076/S-3 who can correct a refusal", () => {
  it("REQ-076/S-3/AC-1 each refusal has one owner", () => {
    expectOwners([
      ["ac-verifiable", "writer", [AC_VERIFIABLE]],
      ["need-described", "person", [NEED_DESCRIBED]],
      ["probe-line-true on a line the writer did not write", "person", [refused("probe-line-true")]],
      ["a missing probe file", "person", [PROBE_FILE]],
      ["no valid verdict", "none", [NO_VERDICT]],
      ["request.md changed during the run", "none", [bare("SPEC_WRITE_REQUEST_CHANGED")]],
      ["invalid files", "writer", [bare("SPEC_WRITE_INVALID")]],
      ["a refusal recorded for another stage", "none", [AC_VERIFIABLE], { recordedFor: "architecture" }],
      ["an unknown code", "person", [UNKNOWN]],
      ["ac-verifiable and need-described", "person", [AC_VERIFIABLE, NEED_DESCRIBED]],
      ["invalid files with a problem on request.md", "writer", [bare("SPEC_WRITE_INVALID"), found("STORY_LIST_MISMATCH", "S-2 is listed but has no file")]],
      ["a missing specs checklist", "writer", [{ ...bare("CHECKLIST_MISSING"), message: "checklist not found: .factory/requests/REQ-010/checklists/specs-S-1.yaml" }]],
      ["ac-verifiable and no valid verdict", "writer", [AC_VERIFIABLE, NO_VERDICT]],
    ]);
  });

  it("REQ-076/S-3/AC-1 an answer gives a problem to the writer, except what only a person changes", () => {
    const answered = { answered: true };
    expectOwners([
      ["an unknown code", "writer", [UNKNOWN], answered],
      ["need-described", "person", [NEED_DESCRIBED], answered],
      ["a missing probe file", "person", [PROBE_FILE], answered],
      ["a line a person wrote", "person", [refused("probe-line-true")], answered],
      ["a missing line the writer may not add", "person", [found("SECURITY_ITEM_MISSING", "cite a security item")], { ...answered, judged: false }],
      ["specs a person wrote", "person", [AC_VERIFIABLE], { written: false }],
      ["specs a person wrote, after an answer", "person", [AC_VERIFIABLE], { ...answered, written: false }],
    ]);
  });

  it("REQ-076/S-3/AC-1 the lines of Notes go to who wrote them, and a stopped run to nobody", () => {
    const missing = [found("SECURITY_ITEM_MISSING", "cite a security item"), found("PROBE_LINE_MISSING", "write a probe line")];
    const unknownItem = [found("SECURITY_ITEM_UNKNOWN", "SEC-001 is not an item of the security checklist")];
    expectOwners([
      ["the writer's refused probe line", "writer", [refused("probe-line-true")], { own: [NO_PROBE_LINE] }],
      ["the writer's refused security line", "writer", [refused("security-line-true")], { own: [SECURITY_LINE] }],
      ["a person's security line beside the writer's probe line", "person", [refused("security-line-true")], { own: [NO_PROBE_LINE] }],
      ["two missing lines, judged", "writer", missing],
      ["two missing lines, not judged", "person", missing, { judged: false }],
      ["a missing security item beside a person's citation", "person", missing.slice(0, 1), { persons: [CITED_LINE] }],
      ["a missing security item beside a person's citation, after an answer", "person", missing.slice(0, 1), { persons: [CITED_LINE], answered: true }],
      ["a missing probe line beside a person's probe line", "person", missing.slice(1), { persons: [NO_PROBE_LINE] }],
      ["a missing security item beside a person's probe line", "writer", missing.slice(0, 1), { persons: [NO_PROBE_LINE] }],
      ["the writer cites an unknown item", "writer", unknownItem, { own: [CITED_LINE] }],
      ["a person cites an unknown item", "person", unknownItem],
      ["a passed story changed", "writer", [bare("SPEC_CORRECT_PASSED")]],
      ["the usage limit", "none", [bare("USAGE_LIMIT")]],
      ["a cost cap beside a correctable problem", "none", [AC_VERIFIABLE, bare("COST_CAP_REACHED")]],
      ["the usage limit on specs a person wrote", "none", [bare("USAGE_LIMIT")], { written: false }],
      ["an amendment refused", "none", [bare("AMEND_BRANCH_MERGED")]],
      ["no actor", "none", [bare("ACTOR_MISSING")]],
    ]);
  });
});

/** A time of the same day, `minute` minutes after 10:00. */
function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 19, 10, minute)).toISOString();
}

/** Records as `steps.jsonl` gives them: read from JSON, so not checked against the step names. */
function steps(...records: readonly Readonly<Record<string, unknown>>[]): readonly StepRecord[] {
  return JSON.parse(JSON.stringify(records.map((record) => ({ level: "L0", target: REQUEST, ...record })))) as readonly StepRecord[];
}

function correction(round: number, minute: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { at: at(minute), step: "spec_correction", stage: "specs", round, problems: [], ...extra };
}

function question(id: string, minute: number, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { at: at(minute), record: "question", id, target: REQUEST, agent: "kernel", stage: "specs", topic: "correction", question: "What now?", recommended: "Say it.", ...extra };
}

function answer(id: string, minute: number): Record<string, unknown> {
  return { at: at(minute), record: "answer", id, text: "Round down." };
}

describe("REQ-076/S-3 the rounds left", () => {
  const TWO = [correction(1, 1), correction(2, 2)];

  it("REQ-076/S-3/AC-2 two rounds, less those recorded since the latest answered question", () => {
    expect(roundsLeft(steps(), [], REQUEST, "specs")).toBe(2);
    expect(roundsLeft(steps(correction(1, 1)), [], REQUEST, "specs")).toBe(1);
    expect(roundsLeft(steps(...TWO), [], REQUEST, "specs")).toBe(0);
    expect(roundsLeft(steps(...TWO), [question("Q-1", 3), answer("Q-1", 4)], REQUEST, "specs")).toBe(2);
    expect(roundsLeft(steps(...TWO, correction(1, 5)), [question("Q-1", 3), answer("Q-1", 4)], REQUEST, "specs")).toBe(1);
  });

  it("REQ-076/S-3/AC-2 a question that is open, older, or of another stage or request gives no round back", () => {
    const cases: readonly [string, Record<string, unknown>[]][] = [
      ["unanswered", [question("Q-1", 3)]],
      ["answered before the rounds", [question("Q-1", -2), answer("Q-1", -1)]],
      ["of another stage", [question("Q-1", 3, { stage: "breakdown" }), answer("Q-1", 4)]],
      ["of another request", [question("Q-1", 3, { target: "REQ-0100" }), answer("Q-1", 4)]],
      ["of no stage", [question("Q-1", 3, { stage: undefined, blocks: "design" }), answer("Q-1", 4)]],
    ];
    for (const [name, questions] of cases) expect.soft(roundsLeft(steps(...TWO), questions, REQUEST, "specs"), name).toBe(0);
  });

  it("REQ-076/S-3/AC-2 the rounds of another stage or request are not counted", () => {
    const others = steps(correction(1, 1, { stage: "breakdown" }), correction(1, 2, { target: "REQ-0100" }), correction(1, 3));
    expect(roundsLeft(others, [], REQUEST, "specs")).toBe(1);
  });
});

/** A specs gate of the request where the verifier refused `item`. */
function refusal(item: "security-line-true" | "probe-line-true", minute: number): GateRecord {
  const reason = "the line is false";
  return {
    at: at(minute),
    level: "L0",
    stage: "specs",
    target: REQUEST,
    result: "fail",
    problems: [{ path: REQUEST_FILE, line: 1, code: "VERIFIER_REFUSED", message: `${item}: ${reason}` }],
    fingerprints: {},
    overridden: false,
    verifier: { run_id: "run-20261219T100000000Z-0000", items: [{ id: item, verdict: "refuse", reason }] },
  };
}

function written(minute: number, ...notes: readonly string[]): Record<string, unknown> {
  return { at: at(minute), step: "spec_written", result: "pass", files: [REQUEST_FILE], notes };
}

const BARE = ["---", "format: 1", "id: REQ-010", "type: bug", "title: One page", "wave: W3", "components: [kernel]", "---", "## Need", "Numbers.", "", "## Scope", "- One page", ""].join("\n");

function withNotes(...lines: readonly string[]): string {
  return `${BARE}\n## Notes\n${lines.join("\n")}\n`;
}

/** What `notesAddition` says when the writer replaces its line `old` by `next`. */
function replaced(old: string, next: string, families: readonly ("security" | "probe")[]): { added: readonly string[]; codes: string[] } {
  const input = {
    before: withNotes("Ada asked for this.", old),
    after: withNotes("Ada asked for this.", next),
    demanded: { security: true, probe: true },
    judged: true,
    own: [old],
    refused: families,
  };
  const result = notesAddition(input);
  return { added: result.added, codes: [...new Set(result.problems.map((item) => item.code))] };
}

describe("REQ-076/S-3 a refused reason is not reworded", () => {
  const SECURITY_REFUSED = refusedFamilies([refusal("security-line-true", 2)], steps(written(1, SECURITY_LINE)));
  const PROBE_REFUSED = refusedFamilies([refusal("probe-line-true", 2)], steps(written(1, NO_PROBE_LINE)));

  it("REQ-076/S-3/AC-5 after a refused reason only a citation, or probe.md, is accepted", () => {
    expect(SECURITY_REFUSED).toEqual(["security"]);
    expect(PROBE_REFUSED).toEqual(["probe"]);
    expect(replaced(SECURITY_LINE, CITED_LINE, SECURITY_REFUSED)).toEqual({ added: [CITED_LINE], codes: [] });
    expect(replaced(NO_PROBE_LINE, PROBE_LINE, PROBE_REFUSED)).toEqual({ added: [PROBE_LINE], codes: [] });
  });

  it("REQ-076/S-3/AC-5 a new reason of the refused family is refused", () => {
    const refusedLine = { added: [], codes: ["SPEC_WRITE_NOTES"] };
    expect(replaced(SECURITY_LINE, "No security item: it reads one file of the user.", SECURITY_REFUSED)).toEqual(refusedLine);
    expect(replaced(NO_PROBE_LINE, "No probe: it calls no outside tool at all.", PROBE_REFUSED)).toEqual(refusedLine);
    // The refused line left as it is would be judged a second time.
    expect(replaced(SECURITY_LINE, SECURITY_LINE, SECURITY_REFUSED)).toEqual(refusedLine);
    expect(replaced(NO_PROBE_LINE, NO_PROBE_LINE, PROBE_REFUSED)).toEqual(refusedLine);
  });

  it("REQ-076/S-3/AC-5 a family is read from the line held at the refusal, not from a citation nor a person's line", () => {
    // The writer took the refused reason away since: the family stays refused.
    expect(refusedFamilies([refusal("security-line-true", 2)], steps(written(1, SECURITY_LINE), written(3, CITED_LINE)))).toEqual(["security"]);
    expect(refusedFamilies([refusal("security-line-true", 2)], steps(written(1, CITED_LINE), written(3, SECURITY_LINE)))).toEqual([]);
    expect(refusedFamilies([refusal("probe-line-true", 2)], steps(written(1, SECURITY_LINE)))).toEqual([]);
    // Without a refused family the writer may give another reason.
    const other = "No probe: it calls no outside tool at all.";
    expect(replaced(NO_PROBE_LINE, other, [])).toEqual({ added: [other], codes: [] });
  });
});
