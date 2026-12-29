import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { stageQuestion } from "../../../src/story/stage-question.ts";
import { screenQuestion } from "../../support/screen-question.ts";

const REQUEST = "REQ-010";
const REQUEST_FILE = ".factory/requests/REQ-010/request.md";
const STORY_FILE = ".factory/requests/REQ-010/stories/S-1.md";
const PERSONS_PROBE = "No probe: it changes one page only.";

type Records = readonly Readonly<Record<string, unknown>>[];

const SCREEN: Records = [{ record: "question", at: "2026-12-19T10:00:00.000Z", level: "L0", ...screenQuestion(REQUEST) }];

function found(code: string, message: string, path = REQUEST_FILE): Problem {
  return { path, line: 3, code, message };
}

const AC_REFUSED = found("VERIFIER_REFUSED", "ac-verifiable: AC-1 names no value to compare", STORY_FILE);
const PROBE_FILE = found("PROBE_FILE_MISSING", "`Probe: probe.md` must name a file of the request folder");
const SECURITY_MISSING = found("SECURITY_ITEM_MISSING", "cite a security item");
const NEED_REFUSED = found("VERIFIER_REFUSED", "need-described: it does not say who waits");

interface Refusal {
  readonly questions?: Records;
  readonly judged?: boolean;
  /** The lines of `Notes` a person wrote. */
  readonly persons?: readonly string[];
}

/** The question on a refused specs stage of REQ-010, whose writer added no line of `Notes`. */
function ask(problems: readonly Problem[], { questions = SCREEN, judged = true, persons = [] }: Refusal = {}): ReturnType<typeof stageQuestion> {
  const input = { request: REQUEST, stage: "specs" as const, problems, judged, own: [], persons, questions };
  return stageQuestion(input);
}

/** An unanswered question of the kernel on the specs stage of REQ-010, with `extra` instead where it says so. */
function open(extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return { record: "question", at: "2026-12-19T10:01:00.000Z", level: "L0", id: "Q-2", target: REQUEST, agent: "kernel", stage: "specs", topic: "correction", question: "What now?", recommended: "Say it.", ...extra };
}

describe("REQ-076/S-4 the question on a refused stage", () => {
  it("REQ-076/S-4/AC-1 the question holds the exact problems and what to do", () => {
    const probe = ask([PROBE_FILE, AC_REFUSED]);
    expect(probe).toMatchObject({ id: "Q-2", target: REQUEST, agent: "kernel", stage: "specs", topic: "correction" });
    for (const item of [PROBE_FILE, AC_REFUSED]) {
      expect(probe?.question).toContain(item.path);
      expect(probe?.question).toContain(item.code);
      expect(probe?.question).toContain(item.message);
    }
    expect(probe?.recommended).toContain("probe.md");
    expect(probe?.recommended).toContain("No probe:");

    const security = ask([SECURITY_MISSING], { judged: false });
    expect(security?.topic).toBe("correction");
    expect(security?.recommended).toContain("Notes");

    const need = ask([AC_REFUSED, NEED_REFUSED]);
    expect(need?.topic).toBe("need");
    expect(need?.question).toContain(NEED_REFUSED.message);
    expect(need?.question).not.toContain("ac-verifiable");
    expect(need?.recommended).toMatch(/answer this question/i);
    expect(need?.recommended).toMatch(/lacks/);
    expect(need?.recommended).toMatch(/\badd(s|ed)\b.*\bto the Need\b/);
  });

  it("REQ-076/S-4/AC-1 nothing is asked while a question of the same request and stage is unanswered", () => {
    expect(ask([AC_REFUSED], { questions: [...SCREEN, open()] })).toBeUndefined();
    expect(ask([NEED_REFUSED], { questions: [...SCREEN, open()] })).toBeUndefined();

    const others: readonly [string, Records][] = [
      ["answered", [open(), { record: "answer", at: "2026-12-19T10:02:00.000Z", level: "L0", id: "Q-2", by: "Ada", text: "Round down." }]],
      ["of another stage", [open({ stage: "breakdown" })]],
      ["of another request", [open({ target: "REQ-0100" })]],
    ];
    for (const [name, records] of others) expect.soft(ask([AC_REFUSED], { questions: [...SCREEN, ...records] })?.id, name).toBe("Q-3");
  });

  it("REQ-076/S-4/AC-1 a correction says what to change, then to answer the question", () => {
    const personsLine = ask([found("VERIFIER_REFUSED", "probe-line-true: the line is false")], { persons: [PERSONS_PROBE] });
    expect(personsLine?.recommended).toMatch(/change\b.*\bline/i);
    const verdict = ask([found("VERDICT_INVALID", "the verifier wrote no verdict", ".fx/verdict.yaml")]);
    expect(verdict?.recommended).toMatch(/repair/i);
    for (const asked of [personsLine, verdict, ask([PROBE_FILE]), ask([SECURITY_MISSING], { judged: false }), ask([AC_REFUSED])]) {
      expect.soft(asked?.recommended, asked?.question).toMatch(/then answer this question\.?$/);
    }
  });
});
