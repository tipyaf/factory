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
const EACH = /(?<![\w$.])(?:it|test)\.each(?![\w$])/g;
const TITLE = /\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/y;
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

const REGEX_KEYWORDS = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await",
]);

/** Whether a `/` after the code ending at index `last` (-1 when none) starts a regex literal rather than a division. */
export function startsRegex(source: string, last: number): boolean {
  if (last < 0) return true;
  const c = source.charAt(last);
  if (/[A-Za-z0-9_$]/.test(c)) {
    const before = source.slice(Math.max(0, last - 40), last + 1);
    const word = /[A-Za-z0-9_$]+$/.exec(before);
    // `o.in` and `#in` are members, not keywords; `...typeof` is one.
    return word !== null && REGEX_KEYWORDS.has(word[0]) && !/(?:(?<!\.)\.\s*|#)$/.test(before.slice(0, word.index));
  }
  // The point of `1.`, and the `</` of a closing tag.
  if (c === "." && /\d/.test(source.charAt(last - 1))) return false;
  if (c === "<" && source.charAt(last + 1) === "/") return false;
  return !")]}".includes(c);
}

/** Index after the regex literal starting at `start` (a `/`): to its closing `/` and flags, or to the end of the line. */
function regexEnd(source: string, start: number): number {
  const newline = source.indexOf("\n", start);
  return regexClose(source, start) ?? (newline === -1 ? source.length : newline);
}

/** Index after the closing `/` and the flags of the regex literal starting at `start`; undefined when its line does not close it. */
export function regexClose(source: string, start: number): number | undefined {
  let i = start + 1;
  let inClass = false;
  while (i < source.length && source.charAt(i) !== "\n") {
    const c = source.charAt(i);
    if (c === "\\") {
      i += source.charAt(i + 1) === "\n" ? 1 : 2;
      continue;
    }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) {
      i += 1;
      while (/[A-Za-z]/.test(source.charAt(i))) i += 1;
      return i;
    }
    i += 1;
  }
  return undefined;
}

/** Index of the parenthesis closing the one at `open`, not counting strings, templates, regex literals and comments, or -1. */
function callEnd(source: string, open: number): number {
  let depth = 0;
  let i = open;
  let last = -1;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === "/" && next !== "/" && next !== "*" && startsRegex(source, last)) {
      i = regexEnd(source, i);
      last = i - 1;
    } else if (c === "/" && next === "/") {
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
      last = end;
    } else if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source.charAt(i) !== c && source.charAt(i) !== "\n") {
        i += source.charAt(i) === "\\" ? 2 : 1;
      }
      i += 1;
      last = i - 1;
    } else {
      if (c !== " " && c !== "\t" && c !== "\n" && c !== "\r") last = i;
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
  const found: { title: string; start: number; open: number }[] = [];
  for (const match of source.matchAll(CALL)) {
    const title = titleOf(source, match);
    if (title !== undefined) found.push({ title, start: match.index, open: source.indexOf("(", match.index) });
  }
  for (const match of source.matchAll(EACH)) {
    const open = eachTitleCall(source, match.index + match[0].length);
    if (open === -1) continue;
    TITLE.lastIndex = open + 1;
    const head = TITLE.exec(source);
    const title = head === null ? undefined : titleOf(source, head);
    if (title !== undefined) found.push({ title, start: match.index, open });
  }
  found.sort((left, right) => left.start - right.start);
  return found.map((item, index) => {
    const close = callEnd(source, item.open);
    const limit = found[index + 1]?.start ?? source.length;
    return { title: item.title, text: source.slice(item.start, close === -1 ? limit : close + 1) };
  });
}

/** The title a call head matched by `CALL` or `TITLE` gives, or undefined when it is not a listed title. */
function titleOf(source: string, match: RegExpExecArray): string | undefined {
  let title = match[1] ?? match[2];
  if (title === undefined) {
    const start = match.index + match[0].length;
    const end = templateEnd(source, start);
    if (end === -1) return undefined;
    title = source.slice(start, end);
    const interpolation = title.indexOf("${");
    if (interpolation !== -1 && !AC_PREFIX.test(title.slice(0, interpolation))) return undefined;
  }
  return title;
}

/** Index of the `(` of the title call that follows `.each` (whose end is `from`) and its table, or -1. */
function eachTitleCall(source: string, from: number): number {
  let i = from;
  while (/\s/.test(source.charAt(i))) i += 1;
  if (source.charAt(i) === "(") {
    const end = callEnd(source, i);
    if (end === -1) return -1;
    i = end + 1;
  } else if (source.charAt(i) === "`") {
    const end = templateEnd(source, i + 1);
    if (end === -1) return -1;
    i = end + 1;
  } else {
    return -1;
  }
  while (/\s/.test(source.charAt(i))) i += 1;
  return source.charAt(i) === "(" ? i : -1;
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
