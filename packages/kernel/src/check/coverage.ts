/** A coverage problem (CODE-002): a stable code, a message, and the file when there is one. */
export interface CoverageProblem {
  readonly code: "AC_UNTESTED" | "AC_OVER_BUDGET" | "TEST_UNKNOWN_AC";
  readonly message: string;
  readonly file?: string;
}

export interface CoverageStory {
  readonly id: string;
  readonly criteria: readonly string[];
  readonly budget: number;
}

export interface TestTitle {
  readonly file: string;
  readonly title: string;
}

const CALL = /(?<![\w$.])(?:it|test)\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/g;
const AC_PREFIX = /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/;

/** Index of the backtick closing the template whose text starts at `start`, or -1. */
function templateEnd(source: string, start: number): number {
  let i = start;
  while (i < source.length) {
    const c = source.charAt(i);
    if (c === "\\") {
      i += 2;
    } else if (c === "`") {
      return i;
    } else if (c === "$" && source.charAt(i + 1) === "{") {
      const end = expressionEnd(source, i + 2);
      if (end === -1) return -1;
      i = end + 1;
    } else {
      i += 1;
    }
  }
  return -1;
}

/** Index of the `}` closing the interpolation whose code starts at `start`, or -1. */
function expressionEnd(source: string, start: number): number {
  let depth = 1;
  let i = start;
  while (i < source.length) {
    const c = source.charAt(i);
    if (c === "`") {
      const end = templateEnd(source, i + 1);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source.charAt(i) !== c && source.charAt(i) !== "\n") {
        i += source.charAt(i) === "\\" ? 2 : 1;
      }
    } else if (c === "{") {
      depth += 1;
    } else if (c === "}") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

/** A listed test call: its title and its source, from `it` or `test` to the closing parenthesis. */
export interface TestSegment {
  readonly title: string;
  readonly text: string;
}

/** Index of the parenthesis closing the one at `open`, not counting strings, templates and comments, or -1. */
function callEnd(source: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === "/" && next === "/") {
      const newline = source.indexOf("\n", i);
      if (newline === -1) return -1;
      i = newline + 1;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) return -1;
      i = end + 2;
    } else if (c === "`") {
      const end = templateEnd(source, i + 1);
      if (end === -1) return -1;
      i = end + 1;
    } else if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source.charAt(i) !== c && source.charAt(i) !== "\n") {
        i += source.charAt(i) === "\\" ? 2 : 1;
      }
      i += 1;
    } else {
      if (c === "(") depth += 1;
      if (c === ")") {
        depth -= 1;
        if (depth === 0) return i;
      }
      i += 1;
    }
  }
  return -1;
}

/**
 * The `it(` and `test(` calls that `testTitles` lists, in source order, each with its source text. A call with no
 * closing parenthesis runs to the start of the next listed call, or to the end of the file.
 */
export function testSegments(source: string): TestSegment[] {
  const found: { title: string; start: number }[] = [];
  for (const match of source.matchAll(CALL)) {
    let title = match[1] ?? match[2];
    if (title === undefined) {
      const start = match.index + match[0].length;
      const end = templateEnd(source, start);
      if (end === -1) continue;
      title = source.slice(start, end);
      const interpolation = title.indexOf("${");
      if (interpolation !== -1 && !AC_PREFIX.test(title.slice(0, interpolation))) continue;
    }
    found.push({ title, start: match.index });
  }
  return found.map((item, index) => {
    const open = source.indexOf("(", item.start);
    const close = callEnd(source, open);
    const limit = found[index + 1]?.start ?? source.length;
    return { title: item.title, text: source.slice(item.start, close === -1 ? limit : close + 1) };
  });
}

/** Titles of the calls of `testSegments`: string literals, or template literals whose text before a `${` starts with a full AC ID. */
export function testTitles(source: string): string[] {
  return testSegments(source).map((segment) => segment.title);
}

function names(title: string, ac: string): boolean {
  if (!title.startsWith(ac)) return false;
  const next = title.charAt(ac.length);
  return !(next >= "0" && next <= "9");
}

export function checkCoverage(input: {
  readonly stories: readonly CoverageStory[];
  readonly titles: readonly TestTitle[];
}): CoverageProblem[] {
  const problems: CoverageProblem[] = [];
  for (const story of input.stories) {
    for (const ac of story.criteria) {
      const count = input.titles.filter((t) => names(t.title, ac)).length;
      if (count === 0) {
        problems.push({ code: "AC_UNTESTED", message: `${ac} is named by no test title` });
      } else if (count > story.budget) {
        problems.push({
          code: "AC_OVER_BUDGET",
          message: `${ac} is named by ${String(count)} test titles, over the budget of ${String(story.budget)}`,
        });
      }
    }
  }
  for (const { file, title } of input.titles) {
    const match = AC_PREFIX.exec(title);
    const story = input.stories.find((s) => s.id === match?.[1]);
    if (match === null || story === undefined) continue;
    if (!story.criteria.some((ac) => names(title, ac))) {
      problems.push({
        code: "TEST_UNKNOWN_AC",
        message: `test title "${title}" names an AC that is not a criterion of ${story.id}`,
        file,
      });
    }
  }
  return problems;
}
