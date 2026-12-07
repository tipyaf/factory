import { problem } from "./common.ts";
import type { Problem } from "./read.ts";

export const AC_LEVELS = ["unit", "integration", "e2e"] as const;
export type AcLevel = (typeof AC_LEVELS)[number];

export interface Criterion {
  readonly number: number;
  readonly title: string;
  /** Null when the `Level:` line is missing or invalid. */
  readonly level: AcLevel | null;
  /** `need` when no `Source:` line is given. */
  readonly source: string;
  readonly line: number;
}

export interface AcceptanceCheck {
  readonly problems: readonly Problem[];
  readonly criteria: readonly Criterion[];
}

interface Line {
  readonly text: string;
  readonly line: number;
}

type Phase = "start" | "given" | "when" | "then" | "level" | "source";

const LEVEL3 = /^### +(.+?)\s*$/;
const AC_TITLE = /^AC-([1-9]\d*) — (\S.*)$/;
const LEVEL_LINE = /^Level:\s*(.*?)\s*$/;
const SOURCE_LINE = /^Source:\s*(.*?)\s*$/;
const SOURCE = /^(need|mockup:[^/\s]+\/[^/\s]+|rule:[A-Z]+-\d+)$/;

const EXPECTED: Record<Phase, string> = {
  start: "an AC starts with a `Given` line",
  given: "expected `Given`, `And` or `When`",
  when: "expected `And` or `Then`",
  then: "expected `Then`, `And` or `Level:`",
  level: "expected `Source:` or the next AC",
  source: "nothing may follow `Source:`",
};

const MISSING: Partial<Record<Phase, string>> = {
  start: "missing `Given` line",
  given: "missing `When` line",
  when: "missing `Then` line",
  then: "missing `Level:` line",
};

function isLevel(value: string): value is AcLevel {
  return (AC_LEVELS as readonly string[]).includes(value);
}

/** The phase after `text`, or undefined when `text` cannot follow `phase`. */
function advance(phase: Phase, text: string): Phase | undefined {
  const and = text.startsWith("And ");
  switch (phase) {
    case "start":
      return text.startsWith("Given ") ? "given" : undefined;
    case "given":
      if (text.startsWith("Given ") || and) return "given";
      return text.startsWith("When ") ? "when" : undefined;
    case "when":
      if (and) return "when";
      return text.startsWith("Then ") ? "then" : undefined;
    case "then":
      if (text.startsWith("Then ") || and) return "then";
      return LEVEL_LINE.test(text) ? "level" : undefined;
    case "level":
      return SOURCE_LINE.test(text) ? "source" : undefined;
    case "source":
      return undefined;
  }
}

function checkCriterion(number: number, title: string, heading: number, body: readonly Line[]): AcceptanceCheck {
  const problems: Problem[] = [];
  let phase: Phase = "start";
  let level: AcLevel | null = null;
  let source = "need";
  for (const { text, line } of body) {
    const next = advance(phase, text);
    if (next === undefined) {
      const message = phase === "when" && text.startsWith("When ") ? "only one `When` line is allowed" : EXPECTED[phase];
      problems.push(problem("AC_STRUCTURE", `${message}, found \`${text}\``, line));
      return { problems, criteria: [{ number, title, level, source, line: heading }] };
    }
    phase = next;
    if (phase === "level") {
      const value = LEVEL_LINE.exec(text)?.[1] ?? "";
      if (isLevel(value)) level = value;
      else problems.push(problem("AC_LEVEL", `level \`${value}\` is not one of ${AC_LEVELS.join(", ")}`, line));
    } else if (phase === "source") {
      source = SOURCE_LINE.exec(text)?.[1] ?? "";
      if (!SOURCE.test(source)) {
        problems.push(problem("AC_SOURCE", `source \`${source}\` must be need, mockup:<screen>/<state> or rule:<RULE-ID>`, line));
      }
    }
  }
  const missing = MISSING[phase];
  if (missing !== undefined) problems.push(problem("AC_STRUCTURE", missing, heading));
  return { problems, criteria: [{ number, title, level, source, line: heading }] };
}

/**
 * Checks the lines of an `Acceptance criteria` section. `startLine` is the file line of `lines[0]`.
 * Returns the problems and the criteria whose heading is well formed.
 */
export function checkAcceptanceSection(lines: readonly string[], startLine: number): AcceptanceCheck {
  const problems: Problem[] = [];
  const criteria: Criterion[] = [];
  const blocks: { title: string; line: number; body: Line[] }[] = [];
  lines.forEach((text, index) => {
    const line = startLine + index;
    const heading = LEVEL3.exec(text)?.[1];
    if (heading !== undefined) blocks.push({ title: heading, line, body: [] });
    else if (text.trim() !== "") blocks.at(-1)?.body.push({ text: text.trim(), line });
  });
  if (blocks.length === 0) {
    return { problems: [problem("AC_NONE", "the section has no acceptance criterion", Math.max(1, startLine - 1))], criteria };
  }
  let expected = 1;
  for (const block of blocks) {
    const match = AC_TITLE.exec(block.title);
    if (match?.[1] === undefined || match[2] === undefined) {
      problems.push(problem("AC_HEADING", "an AC heading must read `AC-<n> — <title>` with an em dash", block.line));
      continue;
    }
    const number = Number(match[1]);
    if (number !== expected) {
      problems.push(problem("AC_NUMBERING", `expected AC-${String(expected)}, found AC-${String(number)}`, block.line));
    }
    expected = number + 1;
    const result = checkCriterion(number, match[2], block.line, block.body);
    problems.push(...result.problems);
    criteria.push(...result.criteria);
  }
  return { problems, criteria };
}
