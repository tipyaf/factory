import { regexEnd, startsRegex } from "./coverage.ts";

const DISABLED_TEST =
  /\b(?:it|test|describe|suite)\.(?:only|skip|todo|skipIf|runIf)\b|\b(?:xit|xdescribe|fit|fdescribe)\(/;

/**
 * Replaces the text of string literals by spaces; newlines and code are kept. With `codeOnly`, comments and regex
 * literals become spaces too, so that each bracket and comma left is one of the code, at its place.
 */
function maskStrings(source: string, codeOnly = false): string {
  const out: string[] = [];
  const braces: number[] = [];
  let i = 0;
  let inTemplate = false;
  /** The end of the last code or literal, which tells a regex literal from a division. */
  let last = -1;
  const blank = (ch: string): string => (ch === "\n" ? "\n" : " ");

  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (inTemplate) {
      if (ch === "\\") {
        out.push(blank(ch), blank(next));
        i += 2;
      } else if (ch === "`") {
        out.push(" ");
        inTemplate = false;
        last = i;
        i += 1;
      } else if (ch === "$" && next === "{") {
        out.push("  ");
        braces.push(0);
        inTemplate = false;
        last = -1;
        i += 2;
      } else {
        out.push(blank(ch));
        i += 1;
      }
    } else if (ch === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out.push(codeOnly ? " ".repeat(stop - i) : source.slice(i, stop));
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      const comment = source.slice(i, stop);
      out.push(codeOnly ? comment.replace(/[^\n]/g, " ") : comment);
      i = stop;
    } else if (codeOnly && ch === "/" && startsRegex(source, last)) {
      const stop = regexEnd(source, i);
      out.push(" ".repeat(stop - i));
      last = stop - 1;
      i = stop;
    } else if (ch === "'" || ch === '"') {
      out.push(" ");
      i += 1;
      while (i < source.length) {
        const c = source[i] ?? "";
        if (c === "\\") {
          const crlf = source[i + 1] === "\r" && source[i + 2] === "\n";
          out.push(blank(c), blank(source[i + 1] ?? ""));
          if (crlf) out.push("\n");
          i += crlf ? 3 : 2;
        } else if (c === "\n") {
          break;
        } else {
          out.push(" ");
          i += 1;
          if (c === ch) break;
        }
      }
      last = i - 1;
    } else if (ch === "`") {
      out.push(" ");
      inTemplate = true;
      i += 1;
    } else {
      if (ch === "{" && braces.length > 0) {
        braces[braces.length - 1] = (braces[braces.length - 1] ?? 0) + 1;
      } else if (ch === "}" && braces.length > 0) {
        const depth = braces[braces.length - 1] ?? 0;
        if (depth === 0) {
          braces.pop();
          inTemplate = true;
          out.push(" ");
          i += 1;
          continue;
        }
        braces[braces.length - 1] = depth - 1;
      }
      out.push(ch);
      if (!/\s/.test(ch)) last = i;
      i += 1;
    }
  }
  return out.join("");
}

/** The folder agents cannot write: a platform block there runs on a platform we run. */
const HOST_TEST_FOLDER = "packages/kernel/test/integration/host/";
const CHAINED_ON_NEXT_LINE = /^\s*\.(?:only|skip|todo|skipIf|runIf)\b/;
const PLATFORM_BLOCK = /\b(?:it|test|describe)\.(?:runIf|skipIf)\(process\.platform (?:===|!==) (?:"(?:darwin|linux)"|'(?:darwin|linux)')\)/g;

/** The masked line with the platform blocks of the raw line blanked, so that only other disabled tests remain. */
function withoutPlatformBlocks(raw: string, masked: string): string {
  if (raw.length !== masked.length) return masked;
  let out = masked;
  for (const match of raw.matchAll(PLATFORM_BLOCK)) {
    const after = raw.slice(match.index + match[0].length);
    if (!after.startsWith("(") && after.trim() !== "") continue;
    out = out.slice(0, match.index) + " ".repeat(match[0].length) + out.slice(match.index + match[0].length);
  }
  return out;
}

/**
 * Line numbers (from 1) of disabled tests in code outside string literals. In a test under `host/`, a `runIf` or
 * `skipIf` whose whole argument is a darwin or linux platform test is not reported.
 */
export function disabledTestLines(source: string, path?: string): readonly number[] {
  const lines: number[] = [];
  const host = path?.startsWith(HOST_TEST_FOLDER) === true;
  const raw = source.split("\n");
  maskStrings(source)
    .split("\n")
    .forEach((line, index) => {
      const checked = host ? withoutPlatformBlocks(raw[index] ?? "", line) : line;
      if (DISABLED_TEST.test(checked) || (host && CHAINED_ON_NEXT_LINE.test(checked))) lines.push(index + 1);
    });
  return lines;
}

/** A test, a suite or a hook by its name, not a method of another object. */
const TEST_CALL = /(?<![\w$.])(it|test|describe|suite|beforeEach|afterEach|beforeAll|afterAll)(?![\w$])/g;
const CHAINED_NAME = /^\s*\.\s*[\w$]+/;
/** The two keys of the Vitest settings, written with a value or in their short form (`{ testTimeout }`). */
const CONFIG_LIMIT = /\b(?:testTimeout|hookTimeout)\s*:(?!\s*0\b)|(?<=[{,]\s*)(?:testTimeout|hookTimeout)(?=\s*[,}])/g;
const OPTION_LIMIT = /\btimeout\b(?!\s*:\s*0\b)/;

interface Argument {
  readonly start: number;
  readonly code: string;
}

/** The arguments of the call whose parenthesis opens at `open` in masked code, and the index of the one that closes it. */
function argumentsAt(code: string, open: number): { readonly args: readonly Argument[]; readonly close: number } {
  const args: Argument[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open; i < code.length; i += 1) {
    const ch = code.charAt(i);
    if ("([{".includes(ch)) depth += 1;
    else if (")]}".includes(ch)) depth -= 1;
    if (depth === 0 || (depth === 1 && ch === ",")) {
      args.push({ start: from, code: code.slice(from, i) });
      from = i + 1;
      if (depth === 0) return { args, close: i };
    }
  }
  return { args: [], close: code.length };
}

/** The call that runs the test or the hook named before `from`: the last one, after `.each(…)`, `.runIf(…)` and the like. */
function finalCall(code: string, from: number): readonly Argument[] {
  let i = from;
  for (;;) {
    const name = CHAINED_NAME.exec(code.slice(i));
    if (name !== null) {
      i += name[0].length;
      continue;
    }
    const open = i + code.slice(i).search(/\S/);
    if (code.charAt(open) !== "(") return [];
    const { args, close } = argumentsAt(code, open);
    if (!/^\s*\(/.test(code.slice(close + 1))) return args;
    i = close + 1;
  }
}

/**
 * Line numbers (from 1) of time limits written on a test or a hook: a last argument other than 0, a `timeout` option
 * other than 0, or a `testTimeout` or `hookTimeout` (ADR-0076). Text in strings and comments is not code.
 * It reads the text, so some forms are not seen: `.each` or `.for` with a type or a table in a template, `.runIf(…)` or
 * `.skipIf(…)` before `.each(…)`, a quoted or spread option, `onTestFinished`, `onTestFailed`, `aroundEach`,
 * `aroundAll`, a test under another name (`test.extend`, `vitest.it`), and a call whose code divides after a `!`, a
 * `++` or a string, or holds a regex right after a `)` or a `}`. Shared options in the second place
 * (`it("name", RETRY, run)`) are refused, whatever they hold, and so is a key that stands alone between braces or
 * commas, even where the code only reads it.
 */
export function timeLimitLines(source: string): readonly number[] {
  const code = maskStrings(source, true);
  const found: number[] = [...code.matchAll(CONFIG_LIMIT)].map((match) => match.index);
  const written = (argument: Argument): number => argument.start + Math.max(0, source.slice(argument.start).search(/\S/));
  for (const match of code.matchAll(TEST_CALL)) {
    const args = finalCall(code, match.index + match[0].length);
    const hook = /^(?:before|after)/.test(match[0]);
    const options = hook ? undefined : args[1];
    const object = options?.code.trimStart().startsWith("{") === true;
    if (object && OPTION_LIMIT.test(options.code)) found.push(written(options));
    // With options before it, the third argument is the function.
    const limit = object ? undefined : args[hook ? 1 : 2];
    if (limit === undefined) continue;
    const text = limit.code.trim();
    // A string literal is masked to nothing, a trailing comma leaves nothing: neither is a limit.
    if (text !== "" && text !== "0") found.push(written(limit));
  }
  const lines = found.map((index) => source.slice(0, index).split("\n").length);
  return [...new Set(lines)].sort((a, b) => a - b);
}
