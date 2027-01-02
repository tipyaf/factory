import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

/** Which integration tests need macOS, from their texts (REQ-095). The signs are facts of a project: its table gives them. */
export interface PlatformSigns {
  /** Texts that work on macOS alone. */
  readonly only: readonly string[];
  /** Functions that need macOS. */
  readonly helpers: readonly string[];
  /** Texts by which a test says that it handles both systems itself. */
  readonly split: readonly string[];
  /** Texts that name a system: a file that holds one, and that nothing shows to need macOS, is for both systems. */
  readonly mentions?: readonly string[];
}

export interface SourceText {
  readonly path: string;
  readonly text: string;
}

export interface PlatformTests {
  /** The files that need macOS. */
  readonly tests: readonly { readonly path: string; readonly why: string }[];
  /** The files for both systems: they run on macOS too. */
  readonly both: readonly { readonly path: string; readonly why: string }[];
  readonly problems: readonly Problem[];
}

/** The list that the computation replaced: nothing reads it. */
export const DELETED_LIST = "scripts/macos-integration-tests.txt";

const MISSING = "PLATFORM_SIGNS_MISSING";
const LIST_BACK = "PLATFORM_LIST_NOT_READ";
const REFUSED = "PLATFORM_LINE_REFUSED";
const NOTHING = "PLATFORM_SIGNS_FIND_NOTHING";
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SUPPORT_FILE = /(?:^|\/)test\/support\/.*\.[cm]?[jt]sx?$/;
const LINE = /^[ \t]*\/\/ needs-macos\b(.*)$/;
const LINE_PARTS = /^ \(([^)]*)\)(?::(.*))?$/;
/** The words of a line that says that the file needs macOS. */
const WORDS = ["fails on Linux", "not on CI"];
/** The word of a line that says that the file is for both systems. */
const PART = "its macOS part";
const WORD_IN_BRACKETS = new RegExp(`\\(\\s*(?:${[...WORDS, PART].join("|")})\\s*\\)`, "i");
/** Where a comment starts on a line, with the punctuation before its words. A `//` or `/*` after a quote, a `\` or a written `\n` is a text. */
const COMMENT = /(?:^|(?<!["'`\\]|\\[nrt])\/[/*])[\s/*#!<>.=([@:-]*/g;
/** The name of the mark, or a short form of it. */
const NAME_AT_START = /^nee?ds?[^\p{L}]*(?:a[^\p{L}]+)?(?:mac(?:[^\p{L}]*os)?x?s?|osx|darwin)(?!\p{L})/iu;
/** What opens a comment among the punctuation at the start of `COMMENT`. */
const OPENER = /[/*]/;
const LETTER_FIRST = /^\p{L}/u;
/** The name alone on a line without a sign of a comment: a line inside a block comment. No code has this form. */
const NAME_ON_ITS_OWN = /^\s*needs?-mac-?os\s*(?:[(:]|$)/i;
const NAME = "needsmacos";
const NAME_BEFORE_ITS_PARTS = /need[s]?[-_\u2010-\u2015]+mac[-_]?os\s*[(:]/i;
const EXPORTED_FUNCTION = /^(?:export (?:async )?function |export const )(\w+)/gm;
/** What follows the name of an exported function, and of an exported arrow. The bound keeps the search short. */
const FUNCTION_HEAD = /^(?:(?:<[^\n]*?>)?\s*\(|\s*(?::[^\n]{0,2000}?)?=\s*(?:async\s*)?(?:<[^\n>]*>\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=\n]*)?=>)/;
/** The next top-level item. Every end of line that `^` knows, so that each item is read once. */
const BODY_END = /[\n\r\u2028\u2029](?:(?:export|function|async function|const|let|class|interface|type)\b|\/\*\*)/;

function isIntegrationTest(path: string): boolean {
  const parts = path.split("/");
  return (parts[0] === "packages" || parts[0] === "scripts") && TEST_FILE.test(path) && parts.includes("test") && parts.includes("integration");
}

/** For each `<` that is closed, where its `>` ends. The `>` of an arrow closes nothing. */
function closedAt(text: string): ReadonlyMap<number, number> {
  const open: number[] = [];
  const ends = new Map<number, number>();
  for (let at = 0; at < text.length; at += 1) {
    if (text.charAt(at) === "<") open.push(at);
    else if (text.charAt(at) === ">" && text.charAt(at - 1) !== "=") {
      const start = open.pop();
      if (start !== undefined) ends.set(start, at + 1);
    }
  }
  return ends;
}

const ONE_WORD = /^\w+$/;

/**
 * What the text calls, with type arguments or without: its words that are called, and a question for any name. The text is
 * read once, whatever the number of names: a text of a branch must not hold the kernel for a long time (REQ-095).
 */
function callsIn(text: string): { readonly words: ReadonlySet<string>; readonly calls: (name: string) => boolean } {
  const ends = closedAt(text);
  const opens = (at: number): boolean => text.charAt(text.charAt(at) === "<" ? (ends.get(at) ?? text.length) : at) === "(";
  const words = new Set<string>();
  for (const match of text.matchAll(/\b\w+(?=[(<])/g)) if (opens(match.index + match[0].length)) words.add(match[0]);
  const calls = (name: string): boolean => {
    if (ONE_WORD.test(name)) return words.has(name);
    // A helper of the table may be more than one word, for example `repo.open`.
    const named = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[(<])`, "g");
    return [...text.matchAll(named)].some((match) => opens(match.index + name.length));
  };
  return { words, calls };
}

/** Exported functions of a module with their bodies, from just after the name to the line before the next top-level item. */
function exportedBodies(text: string): { name: string; body: string }[] {
  return [...text.matchAll(EXPORTED_FUNCTION)].flatMap((match) => {
    const rest = text.slice(match.index + match[0].length);
    const end = BODY_END.exec(rest);
    const body = end ? rest.slice(0, end.index) : rest;
    return FUNCTION_HEAD.test(body) ? [{ name: match[1] ?? "", body }] : [];
  });
}

/** The helpers, and the exported functions of the support files that call one of them, directly or through another. */
function allHelpers(files: readonly SourceText[], helpers: readonly string[]): string[] {
  const functions = files.filter((file) => SUPPORT_FILE.test(file.path)).flatMap((file) => exportedBodies(file.text));
  const callers = new Map<string, string[]>();
  const longer = helpers.filter((helper) => !ONE_WORD.test(helper));
  for (const { name, body } of functions) {
    const { words, calls } = callsIn(body);
    for (const called of [...words, ...longer.filter(calls)]) {
      const known = callers.get(called);
      if (known === undefined) callers.set(called, [name]);
      else known.push(name);
    }
  }
  const names = new Set(helpers);
  // A set gives in the same walk what is added to it during the walk.
  for (const name of names) for (const caller of callers.get(name) ?? []) names.add(caller);
  return [...names];
}

/** What shows that the text of a test needs macOS, else `undefined`. */
function shownBy(text: string, only: readonly string[], helpers: readonly string[]): string | undefined {
  const sign = only.find((item) => text.includes(item));
  if (sign !== undefined) return `it holds \`${sign}\``;
  const helper = helpers.find(callsIn(text).calls);
  return helper === undefined ? undefined : `it calls \`${helper}\``;
}

interface MacLine {
  readonly line: number;
  readonly rest: string;
}

/** Whether one slip of the keyboard gives `name` from `text`: a letter too many, too few or wrong, or two swapped. */
function oneSlip(text: string, name: string): boolean {
  let at = 0;
  while (at < name.length && text.charAt(at) === name.charAt(at)) at += 1;
  const after = (skipText: number, skipName: number): boolean => text.slice(at + skipText) === name.slice(at + skipName);
  const swapped = text.charAt(at) === name.charAt(at + 1) && text.charAt(at + 1) === name.charAt(at) && after(2, 2);
  return after(1, 1) || after(1, 0) || after(0, 1) || swapped;
}

/** Whether a comment of this line is meant as the mark: the line that is read as the mark does not come here. */
function looksLikeTheMark(content: string): boolean {
  if (NAME_ON_ITS_OWN.test(content) || (NAME_AT_START.test(content.trimStart()) && WORD_IN_BRACKETS.test(content))) return true;
  const comments = [...content.matchAll(COMMENT)].filter((match) => OPENER.test(match[0]));
  const first = comments[0];
  if (first === undefined) return false;
  // The rest of the line is read once: it holds each later comment too.
  const rest = content.slice(first.index);
  if (NAME_BEFORE_ITS_PARTS.test(rest) || WORD_IN_BRACKETS.test(rest)) return true;
  return comments.some((comment) => {
    const words = content.slice(comment.index + comment[0].length, comment.index + comment[0].length + 80);
    if (NAME_AT_START.test(words)) return true;
    // The first two words only: a slip is in the name, and `needs a cost` is not one.
    const letters = LETTER_FIRST.test(words) ? words.split(/\P{L}+/u).slice(0, 2).join("").toLowerCase() : "";
    return [9, 10, 11].some((length) => oneSlip(letters.slice(0, length), NAME));
  });
}

/** The lines of a text that are the mark, and the numbers of those that only look like it. */
function macLines(text: string): { readonly marks: MacLine[]; readonly near: number[] } {
  const marks: MacLine[] = [];
  const near: number[] = [];
  for (const [index, content] of text.replace(/^\uFEFF/, "").split("\n").entries()) {
    const found = LINE.exec(content.replace(/\r$/, ""));
    if (found !== null) marks.push({ line: index + 1, rest: found[1] ?? "" });
    else if (looksLikeTheMark(content)) near.push(index + 1);
  }
  return { marks, near };
}

const NOT_READ = "this comment looks like the line `needs-macos` and is not read as it: write `// needs-macos (<why>): <the reason, in words>`, alone at the start of its line, or word the comment otherwise";
const NOT_A_TEST = "the line `needs-macos` is read in an integration test file only: write it in the test, or word the comment otherwise";

/**
 * What is wrong with the lines of a file that has at least one, else the reason that they give and whether it is a need for
 * macOS. `shown` is what shows that the file needs macOS, `seen` the text that shows that it is for both systems.
 */
function readLine(lines: readonly MacLine[], shown: string | undefined, seen: string | undefined): { why: string; needsMac: boolean } | { fault: string } {
  if (lines.length > 1) return { fault: `it has ${String(lines.length)} lines \`needs-macos\`, one is accepted` };
  const parts = LINE_PARTS.exec(lines[0]?.rest ?? "");
  if (parts === null) return { fault: "the line does not have the form `// needs-macos (<why>): <the reason, in words>`" };
  const word = parts[1] ?? "";
  const needsMac = WORDS.includes(word);
  if (!needsMac && word !== PART) return { fault: `\`${word}\` is not \`${WORDS.join("`, `")}\` or \`${PART}\`` };
  const reason = (parts[2] ?? "").trim();
  if (reason === "") return { fault: "the reason is missing after the word" };
  const both = needsMac || seen === undefined ? undefined : `it holds \`${seen}\`, so it is for both systems`;
  const said = shown ?? both;
  if (said !== undefined) return { fault: `the line says nothing: ${said}` };
  return { why: `${word}: ${reason}`, needsMac };
}

/** The integration tests of `files` that need macOS, those for both systems, the lines that are refused, and signs that find nothing. */
export function platformTests(files: readonly SourceText[], signs: PlatformSigns): PlatformTests {
  const helpers = allHelpers(files, signs.helpers);
  const tests: { path: string; why: string }[] = [];
  const both: { path: string; why: string }[] = [];
  const problems: Problem[] = [];
  let found = false;
  const refuse = (path: string, message: string, line: number): void => void problems.push({ ...problem(REFUSED, message, line), path });
  for (const { path, text } of files) {
    if (!isIntegrationTest(path)) {
      // Nobody reads a mark in a support file: it must not be taken as one that works.
      const { marks, near } = SUPPORT_FILE.test(path) ? macLines(text) : { marks: [], near: [] };
      for (const line of [...marks.map((mark) => mark.line), ...near]) refuse(path, NOT_A_TEST, line);
      continue;
    }
    const split = signs.split.find((item) => text.includes(item));
    const shown = split === undefined ? shownBy(text, signs.only, helpers) : undefined;
    if (shown !== undefined) found = true;
    const named = split ?? (shown === undefined ? signs.mentions?.find((item) => text.includes(item)) : undefined);
    const { marks: lines, near } = macLines(text);
    for (const line of near) refuse(path, NOT_READ, line);
    const read = lines.length === 0 ? undefined : readLine(lines, shown, named);
    if (read !== undefined && "fault" in read) refuse(path, read.fault, lines[0]?.line ?? 1);
    const right = read !== undefined && "why" in read ? read : undefined;
    // A right line of a need gives a reason that the text does not show, so a text that names a system does not silence it.
    const why = shown ?? (right?.needsMac === true ? right.why : undefined);
    if (why !== undefined) tests.push({ path, why });
    else if (named !== undefined) both.push({ path, why: `it holds \`${named}\`` });
    else if (right !== undefined) both.push({ path, why: right.why });
  }
  if (!found) problems.push(problem(NOTHING, "the signs of `platform_tests` find nothing: no text of `only` and no helper shows a test that needs macOS", 1));
  return { tests, both, problems };
}

/** Who asks: the guard, the configurations of Vitest, or the step `flaky` of the preflight. */
export type PlatformReader = "guard" | "vitest" | "preflight";

/**
 * What stops a reader. `signs` is undefined when the table has no `platform_tests`, or when there is no table: the preflight
 * then has no test to leave out. `refused` is what is wrong with a table that is there: nobody can tell its signs, so it
 * stops each reader. The guard alone refuses the deleted list.
 */
export function platformFaults(reader: PlatformReader, files: readonly SourceText[], signs: PlatformSigns | undefined, refused: readonly Problem[] = []): readonly Problem[] {
  const missing = problem(MISSING, "the signs of the tests that need macOS are missing: the table has no `platform_tests`", 1);
  const absent = reader === "preflight" ? [] : [missing];
  const computed = refused.length > 0 ? refused : signs === undefined ? absent : platformTests(files, signs).problems;
  if (reader !== "guard" || !files.some((file) => file.path === DELETED_LIST)) return computed;
  const message = `${DELETED_LIST} is not read any more: delete it. A test that needs macOS and whose text shows no sign of \`platform_tests\` says so with the line \`// needs-macos (<why>): <the reason, in words>\`, where <why> is \`${WORDS.join("` or `")}\``;
  return [...computed, { ...problem(LIST_BACK, message, 1), path: DELETED_LIST }];
}
