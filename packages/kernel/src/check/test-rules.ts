import { regexClose, startsRegex } from "./coverage.ts";

const DISABLED_TEST =
  /\b(?:it|test|describe|suite)\.(?:only|skip|todo|skipIf|runIf)\b|\b(?:xit|xdescribe|fit|fdescribe)\(/;

/** A `(` after one of these opens a condition: what follows its `)` is a statement. */
const CONDITION_HEAD = /(?<![\w$#]|\.\s*)(?:if|while|for(?:\s+await)?|with)\s*$/;
/** A `{` after one of these opens an object, not a block. */
const OBJECT_HEAD = /(?:[([,=:?&|]|(?<![\w$.#])(?:return|yield|await|typeof|in|of|throw|case))$/;

/** What the code before a slash tells. */
interface Before {
  /** The index of the last character of code, and of the one before it; -1 when there is none. */
  readonly last: number;
  readonly previous: number;
  /** Whether the last `)` closed a condition, and the last `}` a block. */
  readonly condition: boolean;
  readonly block: boolean;
}

/**
 * `startsRegex`, with what the last character does not tell: a division follows a string, `x++`, `x!` or an object, a
 * regex follows the `)` of a condition, and the `}` of a block that ends its line.
 */
function regexStarts(source: string, before: Before, slash: number): boolean {
  const { last, previous, condition, block } = before;
  const c = source.charAt(last);
  if (last >= 0) {
    if (c === "'" || c === '"' || c === "`") return false;
    if ((c === "+" || c === "-") && source.charAt(last - 1) === c) return false;
    // `x !` asserts only on the line of `x`.
    if (c === "!" && previous >= 0 && !source.slice(previous + 1, last).includes("\n") && !regexStarts(source, { ...before, last: previous, previous: -1 }, last)) return false;
    if (c === ")") return condition;
    // The `</` of a closing tag. `testSegments` reads it after REQ-089/S-2.
    if (c === "<" && slash === last + 1) return false;
    if (c === "}") return block && source.slice(last + 1, slash).includes("\n");
  }
  return startsRegex(source, last);
}

const blank = (ch: string): string => (ch === "\n" ? "\n" : " ");

/** Writes the string literal whose quote is at `start` to `out` as spaces; the index after it, or the end of its line. */
function maskQuoted(source: string, start: number, out: string[]): number {
  let i = start + 1;
  out.push(" ");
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
      if (c === source[start]) break;
    }
  }
  return i;
}

/**
 * Replaces the text of string and regex literals by spaces; newlines and code are kept. With `codeOnly`, comments become
 * spaces too, so that each bracket and comma left is one of the code, at its place. `templates` receives, for each
 * template literal, the index of its first backtick and the index after its last one.
 */
function maskStrings(source: string, codeOnly = false, templates?: Map<number, number>): string {
  const out: string[] = [];
  const braces: number[] = [];
  const opened: number[] = [];
  const parentheses: boolean[] = [];
  /** Whether the last `)` closed a condition. */
  let condition = false;
  /** For each open brace of code, whether it opens a block; then whether the last one closed did. */
  const blocks: boolean[] = [];
  let block = false;
  let i = 0;
  let inTemplate = false;
  /** The end of the last code or literal, which tells a regex literal from a division. */
  let last = -1;
  let previous = -1;
  const reach = (at: number): void => {
    previous = last;
    last = at;
  };

  while (i < source.length) {
    const ch = source[i] ?? "";
    const next = source[i + 1] ?? "";
    if (inTemplate) {
      if (ch === "\\") {
        out.push(blank(ch), blank(next));
        i += 2;
      } else if (ch === "`") {
        out.push(" ");
        templates?.set(opened.pop() ?? i, i + 1);
        inTemplate = false;
        reach(i);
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
    } else if (ch === "/" && regexStarts(source, { last, previous, condition, block }, i) && regexClose(source, i) !== undefined) {
      const stop = regexClose(source, i) ?? i + 1;
      out.push(" ".repeat(stop - i));
      reach(stop - 1);
      i = stop;
    } else if (ch === "'" || ch === '"') {
      i = maskQuoted(source, i, out);
      reach(i - 1);
    } else if (ch === "`") {
      out.push(" ");
      opened.push(i);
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
      if (ch === "(") parentheses.push(CONDITION_HEAD.test(source.slice(Math.max(0, i - 40), i)));
      else if (ch === ")") condition = parentheses.pop() === true;
      else if (ch === "{") blocks.push(!OBJECT_HEAD.test(source.slice(Math.max(0, last - 10), last + 1)));
      else if (ch === "}") block = blocks.pop() === true;
      out.push(ch);
      if (!/\s/.test(ch)) reach(i);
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

const TEST_NAMES = ["it", "test", "describe", "suite"] as const;
const HOOK_NAMES = ["beforeEach", "afterEach", "beforeAll", "afterAll", "aroundEach", "aroundAll"];
/** Also reached through the context of a test, so after a dot. */
const TEST_HOOK_NAMES = ["onTestFinished", "onTestFailed"];
const CHAINED_NAME = /^!?\s*\??\.\s*([\w$]+)/;
const MODIFIER = /^(?:only|skip|todo|skipIf|runIf)$/;
/** The two keys of the Vitest settings, written with a value or in their short form (`{ testTimeout }`). */
const CONFIG_LIMIT = /\b(?:testTimeout|hookTimeout)\s*:(?!\s*0\b)|(?<=[{,]\s*)(?:testTimeout|hookTimeout)(?=\s*[,}])/g;
/** The same keys between quotes: read in the source, where the name is still there. */
const QUOTED_CONFIG_KEY = /(["'])(?:testTimeout|hookTimeout)\1\s*:/g;
const OPTION_LIMIT = /\btimeout\b(?!\s*:\s*0\b)/;
/** Read in the source, where a quoted key is still there. */
const QUOTED_LIMIT = /(?<=[{,]\s*)(["'])timeout\1\s*:(?!\s*0\s*[,}])/;
const SPREAD = /(?<=[{,]\s*)\.\.\./;
/** A key of the options that stops a test, or the others, unless it says `false`. */
const DISABLING_KEY = /(?<=[{,]\s*)(?:only|skip|todo)(?![\w$])(?!\s*:\s*false\s*[,}])/g;
const QUOTED_DISABLING_KEY = /(?<=[{,]\s*)(["'])(?:only|skip|todo)\1\s*:(?!\s*false\s*[,}])/g;
const VITEST_IMPORT = /\bimport\s*\{([^}]*)\}\s*from\s*["']vitest["']/g;
const VITEST_NAMESPACE = /\bimport\s*\*\s*as\s+([\w$]+)\s+from\s*["']vitest["']/g;
/** What calls `skip` after its name: an optional `!`, `.call`, `.apply` or `.bind`, then the parenthesis. */
const CALLED = String.raw`!?(?:\s*\??\.\s*(?:call|apply|bind)(?![\w$]))?\s*(?:\?\.\s*)?\(`;
const SKIP_CALL = new RegExp(String.raw`(?<![\w$])skip${CALLED}`, "g");
/** `skip` between brackets: read in the source, where the name is still there. */
const BRACKET_SKIP_CALL = new RegExp(String.raw`\[\s*(["'\`])skip\1\s*\]${CALLED}`, "g");
/** What a bracket follows when it reads a member, and does not open an array. */
const MEMBER_OF = /[\w$)\]]!?\s*(?:\?\.\s*)?$/;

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

/** The index after the type arguments that open at `open` in masked code. */
function typeArgumentsEnd(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    if (code.charAt(i) === "<") depth += 1;
    else if (code.charAt(i) === ">" && code.charAt(i - 1) !== "=") depth -= 1;
    if (depth === 0) return i + 1;
  }
  return code.length;
}

/** A file, masked, with what reading its calls needs. */
interface Read {
  readonly code: string;
  readonly templates: ReadonlyMap<number, number>;
  /** The names of a test or a suite, ready for a pattern: Vitest's own, and those the file gives them. */
  readonly names: string;
  /** The prefix a call may carry, ready for a pattern: `vitest.`, or the name the file imports all of Vitest under. */
  readonly namespace: string;
}

function read(source: string): Read {
  const templates = new Map<number, number>();
  const code = maskStrings(source, true, templates);
  const names = new Set<string>(TEST_NAMES);
  for (const [, list = ""] of source.matchAll(VITEST_IMPORT)) {
    for (const [, alias = ""] of list.matchAll(/(?<![\w$])(?:it|test|describe|suite)\s+as\s+([\w$]+)/g)) names.add(alias);
  }
  const pattern = (all: Iterable<string>): string => [...all].map((name) => name.replaceAll("$", "\\$")).join("|");
  const imported = [...source.matchAll(VITEST_NAMESPACE)].map(([, name = ""]) => name);
  const namespace = String.raw`(?:(?:${pattern(["vitest", ...imported])})\s*\.\s*)?`;
  // `const slow = test.extend({…})` gives a test another name, which may be extended in its turn. A type may stand
  // before the `=`; it holds no other declaration.
  const extended = new RegExp(
    String.raw`(?<![\w$])(?:const|let|var)\s+([\w$]+)(?:\s*:(?:(?!(?<![\w$])(?:const|let|var)(?![\w$]))[^=]|=>)*|\s*)=\s*${namespace}([\w$]+)\s*\.\s*extend\b`,
    "g",
  );
  for (const [, alias = "", base = ""] of code.matchAll(extended)) {
    if (names.has(base)) names.add(alias);
  }
  return { code, templates, names: pattern(names), namespace };
}

/** Each call of a test, a suite or a hook by its name, not a method of another object. */
function testCalls({ code, names, namespace }: Read): IterableIterator<RegExpExecArray> {
  const own = `(?<![\\w$.])${namespace}(${names}|${HOOK_NAMES.join("|")})`;
  const anywhere = `(?<![\\w$])(${TEST_HOOK_NAMES.join("|")})`;
  return code.matchAll(new RegExp(`(?:${own}|${anywhere})(?![\\w$])`, "g"));
}

/**
 * The call that runs the test or the hook named before `from`: the last one, after `.each(…)`, `.runIf(…)`, type
 * arguments, a table in a template and the like. `modifiers` holds the index of each `.only` and the like that follows
 * a first call, as in `it.extend({…}).only`.
 */
function finalCall({ code, templates }: Read, from: number): { readonly args: readonly Argument[]; readonly modifiers: readonly number[] } {
  let i = from;
  let last: readonly Argument[] | undefined;
  const modifiers: number[] = [];
  for (;;) {
    const name = CHAINED_NAME.exec(code.slice(i));
    if (name !== null) {
      i += name[0].length;
      if (last !== undefined && MODIFIER.test(name[1] ?? "")) modifiers.push(i - 1);
      continue;
    }
    const blank = code.slice(i).search(/\S/);
    const open = blank === -1 ? code.length : i + blank;
    // The backtick of a template is blank in masked code.
    let template: number | undefined;
    for (let j = i; j < open && template === undefined; j += 1) template = templates.get(j);
    if (template !== undefined) i = template;
    else if (code.charAt(open) === "<") i = typeArgumentsEnd(code, open);
    else if (code.charAt(open) === "(") {
      const { args, close } = argumentsAt(code, open);
      last = args;
      i = close + 1;
    } else return { args: last ?? [], modifiers };
  }
}

const isObject = (argument: Argument | undefined): argument is Argument => argument?.code.trimStart().startsWith("{") === true;
const rawText = (source: string, argument: Argument): string => source.slice(argument.start, argument.start + argument.code.length);
const lineNumbers = (source: string, found: readonly number[]): readonly number[] =>
  [...new Set(found.map((index) => source.slice(0, index).split("\n").length))].sort((a, b) => a - b);

/**
 * Line numbers (from 1) of focused, skipped and to-do tests in code outside string literals: a modifier anywhere in the
 * chain of the call, or a key of its options. In a test under `host/`, a `runIf` or `skipIf` whose whole argument is a
 * darwin or linux platform test is not reported. A test that skips itself while it runs is `runtimeSkipLines`.
 * It reads the text and does not parse it. A slash is told from a regex literal by the code before it, so it may be read
 * wrong after the `}` of a block in a `case`, of a type or of a block followed by `!`, or after a JSX element; a quote or
 * a backtick there can then hide what follows. Some other forms are not seen: a test name between parentheses, options
 * held in a variable, a modifier written between brackets or held in a variable, a test renamed by another module, or in
 * the file otherwise than by `const name = test.extend(…)` or a static import of Vitest (`const t = it`,
 * `const { it: t } = …`), an early return, what follows a quote in the text of a JSX element.
 */
export function disabledTestLines(source: string, path?: string): readonly number[] {
  const host = path?.startsWith(HOST_TEST_FOLDER) === true;
  const raw = source.split("\n");
  const readable = (masked: string): string[] =>
    masked.split("\n").map((line, index) => (host ? withoutPlatformBlocks(raw[index] ?? "", line) : line));
  const found: number[] = [];
  // Line by line with the comments kept, so that a test that is commented out is one.
  let start = 0;
  readable(maskStrings(source)).forEach((line, index) => {
    if (DISABLED_TEST.test(line) || (host && CHAINED_ON_NEXT_LINE.test(line))) found.push(start);
    start += (raw[index] ?? "").length + 1;
  });
  const file = read(source);
  const chain = new RegExp(
    `(?<![\\w$])(?:${file.names})(?:!?\\s*\\??\\.\\s*[\\w$]+)*?!?\\s*\\??\\.\\s*(?:only|skip|todo|skipIf|runIf)(?![\\w$])`,
    "g",
  );
  for (const match of readable(file.code).join("\n").matchAll(chain)) found.push(match.index + match[0].length - 1);
  for (const match of testCalls(file)) {
    const { args, modifiers } = finalCall(file, match.index + match[0].length);
    found.push(...modifiers);
    const options = args[1];
    if (!isObject(options)) continue;
    const keys = [...options.code.matchAll(DISABLING_KEY), ...rawText(source, options).matchAll(QUOTED_DISABLING_KEY)];
    for (const key of keys) found.push(options.start + key.index);
  }
  return lineNumbers(source, found);
}

/**
 * Line numbers (from 1) of a call of `skip`, which skips a test while it runs (`ctx.skip()`, `({ skip }) => skip()`,
 * `ctx["skip"]()`, `ctx.skip.call(ctx)`). A context can be handed to any function, so the text does not tell what `skip`
 * belongs to: `list.skip(3)`, `function skip() {}` and a method `{ skip() {} }` are reported too. A test or a suite
 * before the dot (`it.skip(…)`) is left to `disabledTestLines`. Not seen: a context member kept under another name or
 * passed as a value, a member name held in a variable, `(ctx.skip)()`.
 */
export function runtimeSkipLines(source: string): readonly number[] {
  const file = read(source);
  const onTest = new RegExp(`(?<![\\w$])(?:${file.names})(?:!?\\s*\\??\\.\\s*[\\w$]+)*!?\\s*\\??\\.\\s*$`);
  const dotted = [...file.code.matchAll(SKIP_CALL)]
    .map((match) => match.index)
    .filter((index) => !onTest.test(file.code.slice(0, index)));
  // A bracket that is code, not the text of a string or a comment.
  const bracketed = [...source.matchAll(BRACKET_SKIP_CALL)]
    .map((match) => match.index)
    .filter((index) => file.code.charAt(index) === "[" && MEMBER_OF.test(file.code.slice(0, index)));
  return lineNumbers(source, [...dotted, ...bracketed]);
}

/**
 * Line numbers (from 1) of time limits written on a test or a hook: a last argument other than 0, a `timeout` option
 * other than 0, or a `testTimeout` or `hookTimeout` (ADR-0076). Text in strings and comments is not code.
 * It reads the text, so some forms are not seen: a limit held in a variable that is not an argument, a setting assigned
 * (`config.testTimeout = 5`) or whose key stands between brackets, a test renamed by another module, or in the file
 * otherwise than by `const name = test.extend(…)` or a static import of Vitest, and a regex right after a `}` on the
 * same line. Shared options in the second place
 * (`it("name", RETRY, run)`) or spread into the options are refused, whatever they hold, and so is a key that stands
 * alone between braces or commas, even where the code only reads it.
 */
export function timeLimitLines(source: string): readonly number[] {
  const file = read(source);
  const found: number[] = [...file.code.matchAll(CONFIG_LIMIT)].map((match) => match.index);
  for (const match of source.matchAll(QUOTED_CONFIG_KEY)) {
    const colon = match.index + match[0].length - 1;
    // A key of the code: a brace or a comma stands before it, and its colon is not the text of a string or a comment.
    if (/[{,]\s*$/.test(file.code.slice(0, match.index)) && /^:(?!\s*0\b)/.test(file.code.slice(colon))) found.push(match.index);
  }
  const written = (argument: Argument): number => argument.start + Math.max(0, source.slice(argument.start).search(/\S/));
  for (const match of testCalls(file)) {
    const { args } = finalCall(file, match.index + match[0].length);
    const hook = /^(?:before|after|around|onTest)/.test(match[1] ?? match[2] ?? "");
    const options = hook ? undefined : args[1];
    const object = isObject(options);
    if (object && (OPTION_LIMIT.test(options.code) || SPREAD.test(options.code) || QUOTED_LIMIT.test(rawText(source, options)))) {
      found.push(written(options));
    }
    // With options before it, the third argument is the function.
    const limit = object ? undefined : args[hook ? 1 : 2];
    if (limit === undefined) continue;
    const text = limit.code.trim();
    // A string literal is masked to nothing, a trailing comma leaves nothing: neither is a limit.
    if (text !== "" && text !== "0") found.push(written(limit));
  }
  return lineNumbers(source, found);
}
