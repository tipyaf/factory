import { regexEnd, startsRegex } from "./coverage.ts";

const DISABLED_TEST =
  /\b(?:it|test|describe|suite)\.(?:only|skip|todo|skipIf|runIf)\b|\b(?:xit|xdescribe|fit|fdescribe)\(/;

/** A `(` after one of these opens a condition: what follows its `)` is a statement. */
const CONDITION_HEAD = /(?<![\w$.])(?:if|while|for(?:\s+await)?|with)\s*$/;

/**
 * `startsRegex`, with what the last character does not tell: a division follows a string, `x++`, `x!` or `x!!`, a regex
 * follows the `)` of a condition, and a `}` that ends its line.
 */
function regexStarts(source: string, last: number, slash: number, condition: boolean): boolean {
  const c = source.charAt(last);
  if (last >= 0) {
    if (c === "'" || c === '"' || c === "`") return false;
    if ((c === "+" || c === "-") && source.charAt(last - 1) === c) return false;
    if (c === "!") {
      let before = last - 1;
      while (source.charAt(before) === "!") before -= 1;
      // No value ends with the `)` of a condition; after another `)` the `!` is an assertion. A `}` is taken for the end of a block.
      if (source.charAt(before) === ")") return condition;
      if (source.charAt(before) !== "}" && /[^\s]/.test(source.charAt(before)) && !startsRegex(source, before)) return false;
    }
    if (c === ")") return condition;
    if (c === "}") return source.slice(last + 1, slash).includes("\n");
  }
  return startsRegex(source, last);
}

/**
 * Replaces the text of string and regex literals by spaces; newlines and code are kept. With `codeOnly`, comments become
 * spaces too, so that each bracket and comma left is one of the code, at its place. `templates` receives, for each
 * template literal, the index of its first backtick and the index after its last one.
 * It guesses which slash opens a regex. `check-tests` uses it only for a file that the parser does not read. It is kept
 * because REQ-091/S-3 takes it over.
 */
function maskStrings(source: string, codeOnly = false, templates?: Map<number, number>): string {
  const out: string[] = [];
  const braces: number[] = [];
  const opened: number[] = [];
  const parentheses: boolean[] = [];
  /** Whether the last `)` closed a condition. */
  let condition = false;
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
        templates?.set(opened.pop() ?? i, i + 1);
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
    } else if (ch === "/" && regexStarts(source, last, i, condition)) {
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
      out.push(ch);
      if (!/\s/.test(ch)) last = i;
      i += 1;
    }
  }
  return out.join("");
}

/** A string, a regex, a text of JSX (`text`), a part of a template literal with its backtick or brace, or a comment. */
export interface Literal {
  readonly kind: "text" | "template" | "comment";
  readonly start: number;
  readonly end: number;
}

/** `maskStrings` for a file whose literals a parser gave, in order: nothing is guessed. */
function maskLiterals(source: string, literals: readonly Literal[], codeOnly: boolean, templates?: Map<number, number>): string {
  const out: string[] = [];
  const opened: number[] = [];
  let from = 0;
  for (const { kind, start, end } of literals) {
    const text = source.slice(start, end);
    out.push(source.slice(from, start), kind === "comment" && !codeOnly ? text : text.replace(/[^\n]/g, " "));
    from = end;
    if (kind !== "template") continue;
    if (text.startsWith("`")) opened.push(start);
    if (text.endsWith("`")) templates?.set(opened.pop() ?? start, end);
  }
  out.push(source.slice(from));
  return out.join("");
}

/** The source with a space for each character of a comment: what `code` lacks of `commented`. */
function withoutComments(source: string, code: string, commented: string): string {
  let out = "";
  let from = 0;
  for (let i = 0; i < source.length; i += 1) {
    if (code.charAt(i) === commented.charAt(i)) continue;
    out += `${source.slice(from, i)} `;
    from = i + 1;
  }
  return out + source.slice(from);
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
const CHAINED_NAME = /^\s*\??\.\s*([\w$]+)/;
const MODIFIER = /^(?:only|skip|todo|skipIf|runIf)$/;
/** The two keys of the Vitest settings, written with a value or in their short form (`{ testTimeout }`). */
const CONFIG_LIMIT = /\b(?:testTimeout|hookTimeout)\s*:(?!\s*0\b)|(?<=[{,]\s*)(?:testTimeout|hookTimeout)(?=\s*[,}])/g;
/** The same keys between quotes: read in `text`, where the name is still there. */
const QUOTED_CONFIG_KEY = /(["'])(?:testTimeout|hookTimeout)\1\s*:/g;
const OPTION_LIMIT = /\btimeout\b(?!\s*:\s*0\b)/;
/** Read in `text`, where a quoted key is still there. */
const QUOTED_LIMIT = /(?<=[{,]\s*)(["'])timeout\1\s*:(?!\s*0\s*[,}])/g;
const SPREAD = /(?<=[{,]\s*)\.\.\./;
/** A key of the options that stops a test, or the others, unless it says `false`. */
const DISABLING_KEY = /(?<=[{,]\s*)(?:only|skip|todo)(?![\w$])(?!\s*:\s*false\s*[,}])/g;
const QUOTED_DISABLING_KEY = /(?<=[{,]\s*)(["'])(?:only|skip|todo)\1\s*:(?!\s*false\s*[,}])/g;
/** Two forms of an import up to its module, read in `code`: what a string or a regex says is none, and hides none. */
const NAMED_IMPORT = /\bimport\s*\{([^}]*)\}\s*from(?![\w$])/g;
const NAMESPACE_IMPORT = /\bimport\s*\*\s*as\s+([\w$]+)\s+from(?![\w$])/g;
/** The module after them: read in `text`, where its name is still there. */
const FROM_VITEST = /^\s*(["'])vitest\1/;
/** Each `!` after a name, if any, on its line: on the next one it opens another statement. */
const BANGS = String.raw`(?:[^\S\n]*!(?!=))*`;
/** What may stand before the parenthesis of a call or the dot of a member: `it!(…)`, `it!!.only`, `it?.(…)`, `it!?.(…)`. */
const ASSERTED = new RegExp(String.raw`^${BANGS}(?:\s*\?\.(?=\s*[(<]))?`);
/** What calls `skip` after its name: `.call`, `.apply` or `.bind`, or none, then the parenthesis. */
const CALLED = String.raw`${BANGS}(?:\s*\??\.\s*(?:call|apply|bind)(?![\w$])${BANGS})?\s*(?:\?\.\s*)?\(`;
const SKIP_CALL = new RegExp(String.raw`(?<![\w$])skip${CALLED}`, "g");
/** `skip` between brackets: read in `text`, where the name is still there. */
const BRACKET_SKIP_CALL = new RegExp(String.raw`\[\s*(["'\`])skip\1\s*\]${CALLED}`, "g");
/** What a bracket follows when it reads a member, and does not open an array. */
const MEMBER_OF = new RegExp(String.raw`[\w$)\]]${BANGS}\s*(?:\?\.\s*)?$`);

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
  /** `code` with its comments. */
  readonly commented: string;
  /** The source with its comments blank, and nothing else: what a string says is still there, and no comment stands in it. */
  readonly text: string;
  readonly templates: ReadonlyMap<number, number>;
  /** The names of a test or a suite, ready for a pattern: Vitest's own, and those the file gives them. */
  readonly names: string;
  /** The prefix a call may carry, ready for a pattern: `vitest.`, or the name the file imports all of Vitest under. */
  readonly namespace: string;
}

function read(source: string, literals?: readonly Literal[]): Read {
  const templates = new Map<number, number>();
  const code = literals === undefined ? maskStrings(source, true, templates) : maskLiterals(source, literals, true, templates);
  const commented = literals === undefined ? maskStrings(source) : maskLiterals(source, literals, false);
  const text = withoutComments(source, code, commented);
  const names = new Set<string>(TEST_NAMES);
  /** What each import of Vitest in the form of `form` takes. */
  const fromVitest = (form: RegExp): readonly string[] =>
    [...code.matchAll(form)].filter((match) => FROM_VITEST.test(text.slice(match.index + match[0].length))).map(([, taken = ""]) => taken);
  for (const list of fromVitest(NAMED_IMPORT)) {
    for (const [, alias = ""] of list.matchAll(/(?<![\w$])(?:it|test|describe|suite)\s+as\s+([\w$]+)/g)) names.add(alias);
  }
  const pattern = (all: Iterable<string>): string => [...all].map((name) => name.replaceAll("$", "\\$")).join("|");
  const namespace = String.raw`(?:(?:${pattern(["vitest", ...fromVitest(NAMESPACE_IMPORT)])})\s*\.\s*)?`;
  // `const slow = test.extend({…})` gives a test another name, which may be extended in its turn. A type may stand
  // before the `=`; it holds no other declaration.
  const extended = new RegExp(
    String.raw`(?<![\w$])(?:const|let|var)\s+([\w$]+)(?:\s*:(?:(?!(?<![\w$])(?:const|let|var)(?![\w$]))[^=]|=>)*|\s*)=\s*${namespace}([\w$]+)\s*\.\s*extend\b`,
    "g",
  );
  for (const [, alias = "", base = ""] of code.matchAll(extended)) {
    if (names.has(base)) names.add(alias);
  }
  return { code, commented, text, templates, names: pattern(names), namespace };
}

/** Each call of a test, a suite or a hook by its name, not a method of another object. */
function testCalls({ code, names, namespace }: Read): IterableIterator<RegExpExecArray> {
  const own = `(?<![\\w$.])${namespace}(${names}|${HOOK_NAMES.join("|")})`;
  const anywhere = `(?<![\\w$])(${TEST_HOOK_NAMES.join("|")})`;
  return code.matchAll(new RegExp(`(?:${own}|${anywhere})(?![\\w$])`, "g"));
}

/**
 * The arguments of the calls that may run the test or the hook named before `from`: the last one, after `.each(…)`,
 * `.runIf(…)`, type arguments, a table in a template and the like, and each one that a `!` or a `?.` follows, as in
 * `it("a", run)?.then()`. `modifiers` holds the index of each `.only` and the like that follows a first call, as in
 * `it.extend({…}).only`.
 */
function runningCalls({ code, templates }: Read, from: number): { readonly calls: readonly (readonly Argument[])[]; readonly modifiers: readonly number[] } {
  let i = from;
  let last: readonly Argument[] | undefined;
  const calls: (readonly Argument[])[] = [];
  const modifiers: number[] = [];
  for (;;) {
    if (last !== undefined && /^\s*(?:!|\?\.)/.test(code.slice(i))) calls.push(last);
    i += ASSERTED.exec(code.slice(i))?.[0].length ?? 0;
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
    } else return { calls: last === undefined ? calls : [...calls, last], modifiers };
  }
}

const isObject = (argument: Argument | undefined): argument is Argument => argument?.code.trimStart().startsWith("{") === true;
/** Where the quoted keys that `pattern` finds in an argument stand in it. The colon of a key is code: text in a string is none. */
const quotedKeys = ({ text }: Read, { start, code }: Argument, pattern: RegExp): readonly number[] =>
  [...text.slice(start, start + code.length).matchAll(pattern)].filter((key) => code.charAt(key.index + key[0].length - 1) === ":").map((key) => key.index);
const lineNumbers = (source: string, found: readonly number[]): readonly number[] =>
  [...new Set(found.map((index) => source.slice(0, index).split("\n").length))].sort((a, b) => a - b);

/**
 * Line numbers (from 1) of focused, skipped and to-do tests in code outside string literals: a modifier anywhere in the
 * chain of the call, or a key of its options. In a test under `host/`, a `runIf` or `skipIf` written directly on `it`,
 * `test` or `describe`, whose whole argument is a darwin or linux platform test, is not reported. A test that skips itself while it runs is `runtimeSkipLines`.
 * `literals` is what a parser found in the file. Without it, as for a file that the parser does not read, strings and regex literals are told from the code by the
 * characters before them, which may be wrong after some slashes (`1. / 2`, a regex after the `}` of a block on the same
 * line): what follows may then not be seen.
 * The rules read the text between the literals, so some forms are not seen. This list is not complete: options held in
 * a variable, a modifier written between brackets or held in a variable, a test name between parentheses, a test renamed
 * by another module, or in the file otherwise than by `const name = test.extend(…)` or a static import of Vitest
 * (`const t = it`, `const { it: t } = …`), an early return.
 */
export function disabledTestLines(source: string, path?: string, literals?: readonly Literal[]): readonly number[] {
  const host = path?.startsWith(HOST_TEST_FOLDER) === true;
  const raw = source.split("\n");
  const readable = (masked: string): string[] =>
    masked.split("\n").map((line, index) => (host ? withoutPlatformBlocks(raw[index] ?? "", line) : line));
  const found: number[] = [];
  // Line by line with the comments kept, so that a test that is commented out is one.
  let start = 0;
  const file = read(source, literals);
  readable(file.commented).forEach((line, index) => {
    if (DISABLED_TEST.test(line) || (host && CHAINED_ON_NEXT_LINE.test(line))) found.push(start);
    start += (raw[index] ?? "").length + 1;
  });
  const chain = new RegExp(
    `(?<![\\w$])(?:${file.names})(?:${BANGS}\\s*\\??\\.\\s*[\\w$]+)*?${BANGS}\\s*\\??\\.\\s*(?:only|skip|todo|skipIf|runIf)(?![\\w$])`,
    "g",
  );
  for (const match of readable(file.code).join("\n").matchAll(chain)) found.push(match.index + match[0].length - 1);
  for (const match of testCalls(file)) {
    const { calls, modifiers } = runningCalls(file, match.index + match[0].length);
    found.push(...modifiers);
    for (const [, options] of calls) {
      if (!isObject(options)) continue;
      const keys = [...[...options.code.matchAll(DISABLING_KEY)].map((key) => key.index), ...quotedKeys(file, options, QUOTED_DISABLING_KEY)];
      for (const key of keys) found.push(options.start + key);
    }
  }
  return lineNumbers(source, found);
}

/**
 * Line numbers (from 1) of a call of `skip`, which skips a test while it runs (`ctx.skip()`, `({ skip }) => skip()`,
 * `ctx["skip"]()`, `ctx.skip.call(ctx)`). A context can be handed to any function, so the text does not tell what `skip`
 * belongs to: `list.skip(3)`, `function skip() {}` and a method `{ skip() {} }` are reported too. A test or a suite
 * before the dot (`it.skip(…)`) is left to `disabledTestLines`. Some forms are not seen, for example a context member kept
 * under another name or passed as a value, a member name held in a variable, `(ctx.skip)()`. `literals`: see
 * `disabledTestLines`.
 */
export function runtimeSkipLines(source: string, literals?: readonly Literal[]): readonly number[] {
  const file = read(source, literals);
  const onTest = new RegExp(`(?<![\\w$])(?:${file.names})(?:${BANGS}\\s*\\??\\.\\s*[\\w$]+)*${BANGS}\\s*\\??\\.\\s*$`);
  const dotted = [...file.code.matchAll(SKIP_CALL)]
    .map((match) => match.index)
    .filter((index) => !onTest.test(file.code.slice(0, index)));
  // A bracket that is code, not the text of a string or a comment.
  const bracketed = [...file.text.matchAll(BRACKET_SKIP_CALL)]
    .map((match) => match.index)
    .filter((index) => file.code.charAt(index) === "[" && MEMBER_OF.test(file.code.slice(0, index)));
  return lineNumbers(source, [...dotted, ...bracketed]);
}

/**
 * Line numbers (from 1) of time limits written on a test or a hook: a last argument other than 0, a `timeout` option
 * other than 0, or a `testTimeout` or `hookTimeout` (ADR-0076). Text in strings and comments is not code.
 * It reads the text, so some forms are not seen. This list is not complete: a limit held in a variable that is not an
 * argument, a setting assigned (`config.testTimeout = 5`) or whose key stands between brackets, a test renamed by
 * another module, or in the file otherwise than by `const name = test.extend(…)` or a static import of Vitest.
 * `literals`: see `disabledTestLines`.
 * Shared options in the second place (`it("name", RETRY, run)`) or spread into the options are refused, whatever they
 * hold, and so is a key that stands alone between braces or commas, even where the code only reads it.
 */
export function timeLimitLines(source: string, literals?: readonly Literal[]): readonly number[] {
  const file = read(source, literals);
  const found: number[] = [...file.code.matchAll(CONFIG_LIMIT)].map((match) => match.index);
  for (const match of file.text.matchAll(QUOTED_CONFIG_KEY)) {
    const colon = match.index + match[0].length - 1;
    // A key of the code: a brace or a comma stands before it, and its colon is not the text of a string or a comment.
    if (/[{,]\s*$/.test(file.code.slice(0, match.index)) && /^:(?!\s*0\b)/.test(file.code.slice(colon))) found.push(match.index);
  }
  const written = (argument: Argument): number => argument.start + Math.max(0, file.text.slice(argument.start).search(/\S/));
  for (const match of testCalls(file)) {
    const hook = /^(?:before|after|around|onTest)/.test(match[1] ?? match[2] ?? "");
    for (const args of runningCalls(file, match.index + match[0].length).calls) {
      const options = hook ? undefined : args[1];
      const object = isObject(options);
      if (object && (OPTION_LIMIT.test(options.code) || SPREAD.test(options.code) || quotedKeys(file, options, QUOTED_LIMIT).length > 0)) {
        found.push(written(options));
      }
      // With options before it, the third argument is the function.
      const limit = object ? undefined : args[hook ? 1 : 2];
      if (limit === undefined) continue;
      const text = limit.code.trim();
      // A string literal is masked to nothing, a trailing comma leaves nothing: neither is a limit.
      if (text !== "" && text !== "0") found.push(written(limit));
    }
  }
  return lineNumbers(source, found);
}
