import { describe, expect, it } from "vitest";
import { screenDecision } from "../../../src/story/bug-design.ts";
import { readLoopConfig } from "../../../src/story/config.ts";

type Row = Readonly<Record<string, unknown>>;

/** `silent` declares nothing about its screens. */
const { components: DECLARED } = readLoopConfig(
  [
    "format: 1",
    "components:",
    "  api:",
    "    path: packages/api",
    "    has_screens: false",
    "  jobs:",
    "    path: packages/jobs",
    "    has_screens: false",
    "  web:",
    "    path: packages/web",
    "    has_screens: true",
    "  silent:",
    "    path: packages/silent",
    "",
  ].join("\n"),
);

/** The `n`-th screen question of REQ-010, with `changes`. */
function asked(n: number, changes: Row = {}): Row {
  return {
    record: "question",
    at: `2026-12-2${String(n)}T10:00:00.000Z`,
    level: "L1",
    id: `Q-REQ-010-${String(n)}`,
    target: "REQ-010",
    agent: "kernel",
    question: "Does the bug of REQ-010 change a screen? Answer changed or unchanged.",
    blocks: "design",
    recommended: "changed",
    why: "nothing says it",
    ...changes,
  };
}

function answered(n: number, text: string, id = `Q-REQ-010-${String(n)}`): Row {
  return { record: "answer", at: `2026-12-2${String(n)}T11:00:00.000Z`, level: "L1", id, by: "Ada", text };
}

interface Case {
  readonly screens?: "changed" | "unchanged";
  readonly components?: readonly string[];
  readonly questions?: readonly Row[];
}

/** The decision for the bug REQ-010, without a dossier; by default on `silent`, with no question. */
function decide({ screens, components = ["silent"], questions = [] }: Case): unknown {
  return screenDecision({ request: "REQ-010", ...(screens === undefined ? {} : { screens }), components, declared: DECLARED, questions });
}

const BY_REQUEST = { decision: "skip", source: "request", reason: "the request declares that no screen changes" };
const BY_COMPONENT = { decision: "skip", source: "component", reason: "no component of the request has a screen" };
const NO_SCREEN = ["api", "jobs"];

function byAnswer(n: number): Row {
  return { decision: "skip", source: "answer", reason: `answer of Ada to Q-REQ-010-${String(n)}: no screen changes` };
}

describe("REQ-066/S-2 the screen decision of a bug", () => {
  it("REQ-066/S-2/AC-1 the declared value wins over the answer, and the answer over the components", () => {
    const cases: readonly [string, Case, Row][] = [
      ["changed, on components without a screen", { screens: "changed", components: NO_SCREEN }, { decision: "design", source: "request" }],
      ["changed, answered unchanged", { screens: "changed", questions: [asked(1), answered(1, "unchanged")] }, { decision: "design", source: "request" }],
      ["unchanged, answered changed", { screens: "unchanged", questions: [asked(1), answered(1, "changed")] }, BY_REQUEST],
      ["answered changed, on components without a screen", { components: NO_SCREEN, questions: [asked(1), answered(1, "changed")] }, { decision: "design", source: "answer" }],
      ["answered unchanged, on a component with screens", { components: ["web"], questions: [asked(1), answered(1, "unchanged")] }, byAnswer(1)],
      ["answered with spaces and capitals", { questions: [asked(1), answered(1, " Unchanged\n")] }, byAnswer(1)],
      ["every component without a screen", { components: NO_SCREEN }, BY_COMPONENT],
    ];
    for (const [name, input, expected] of cases) expect(decide(input), name).toEqual(expected);
  });

  it("REQ-066/S-2/AC-1 the last answered question decides", () => {
    const first = [asked(1), answered(1, "changed")];
    expect(decide({ questions: [...first, asked(2), answered(2, "unchanged")] })).toEqual(byAnswer(2));
    expect(decide({ questions: [asked(1), answered(1, "unchanged"), asked(2), answered(2, "changed")] })).toEqual({ decision: "design", source: "answer" });
    expect(decide({ questions: [...first, asked(2)] }), "the second waits").toEqual({ decision: "design", source: "answer" });
    expect(decide({ questions: [asked(1), answered(1, "maybe"), asked(2), answered(2, "unchanged")] }), "a doubt, then an answer").toEqual(byAnswer(2));
  });

  it("REQ-066/S-2/AC-1 anything else asks, and an answer to another question decides nothing", () => {
    const unchanged = answered(1, "unchanged");
    const cases: readonly [string, Case][] = [
      ["nothing says it", {}],
      ["the answer maybe", { questions: [asked(1), answered(1, "maybe")] }],
      ["a sentence that holds the word", { questions: [asked(1), answered(1, "unchanged, I think")] }],
      ["a question with no answer", { questions: [asked(1)] }],
      ["no component", { components: [] }],
      ["one of two components says nothing", { components: ["api", "silent"] }],
      ["one of two components has screens", { components: ["api", "web"] }],
      ["a component the project does not declare", { components: ["api", "ghost"] }],
      ["a question of an agent", { questions: [asked(1, { agent: "developer" }), unchanged] }],
      ["a question that blocks something else", { questions: [asked(1, { blocks: "AC-1" }), unchanged] }],
      ["a question on another request", { questions: [asked(1, { target: "REQ-910" }), unchanged] }],
      ["an id that does not name the request", { questions: [asked(1, { id: "Q-1" }), answered(1, "unchanged", "Q-1")] }],
    ];
    for (const [name, input] of cases) expect(decide(input), name).toEqual({ decision: "ask" });
  });
});
