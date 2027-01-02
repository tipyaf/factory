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
const EXPORTED_FUNCTION =
  /^(export (?:async )?function |export const )(\w+)(?=(?:<[^\n]*?>)?\s*\(|\s*(?::[^\n]*?)?=\s*(?:async\s*)?(?:<[^\n>]*>\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=\n]*)?=>)/gm;
const BODY_END = /\n(?:(?:export|function|async function|const|let|class|interface|type)\b|\/\*\*)/;

function isIntegrationTest(path: string): boolean {
  const parts = path.split("/");
  return (parts[0] === "packages" || parts[0] === "scripts") && TEST_FILE.test(path) && parts.includes("test") && parts.includes("integration");
}

/** Where the type arguments that start at `start` end, else `start` when none starts there. The `>` of an arrow closes nothing. */
function afterTypeArguments(text: string, start: number): number {
  if (text.charAt(start) !== "<") return start;
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    if (text.charAt(at) === "<") depth += 1;
    else if (text.charAt(at) === ">" && text.charAt(at - 1) !== "=") depth -= 1;
    if (depth === 0) return at + 1;
  }
  return text.length;
}

/** Whether the text calls this function, with type arguments or without. */
function calls(text: string, name: string): boolean {
  const named = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[(<])`, "g");
  return [...text.matchAll(named)].some((match) => text.charAt(afterTypeArguments(text, match.index + name.length)) === "(");
}

/** Exported functions of a module with their bodies, from just after the name to the line before the next top-level item. */
function exportedBodies(text: string): { name: string; body: string }[] {
  return [...text.matchAll(EXPORTED_FUNCTION)].map((match) => {
    const name = match[2] ?? "";
    const rest = text.slice(match.index + (match[1] ?? "").length + name.length);
    const end = BODY_END.exec(rest);
    return { name, body: end ? rest.slice(0, end.index) : rest };
  });
}

/** The helpers, and the exported functions of the support files that call one of them, directly or through another. */
function allHelpers(files: readonly SourceText[], helpers: readonly string[]): string[] {
  const functions = files.filter((file) => SUPPORT_FILE.test(file.path)).flatMap((file) => exportedBodies(file.text));
  const names = new Set(helpers);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { name, body } of functions) {
      if (names.has(name) || ![...names].some((helper) => calls(body, helper))) continue;
      names.add(name);
      grew = true;
    }
  }
  return [...names];
}

/** What shows that the text of a test needs macOS, else `undefined`. */
function shownBy(text: string, only: readonly string[], helpers: readonly string[]): string | undefined {
  const sign = only.find((item) => text.includes(item));
  if (sign !== undefined) return `it holds \`${sign}\``;
  const helper = helpers.find((name) => calls(text, name));
  return helper === undefined ? undefined : `it calls \`${helper}\``;
}

interface MacLine {
  readonly line: number;
  readonly rest: string;
}

const macLines = (text: string): MacLine[] =>
  text.split("\n").flatMap((content, index) => {
    const found = LINE.exec(content.replace(/\r$/, ""));
    return found === null ? [] : [{ line: index + 1, rest: found[1] ?? "" }];
  });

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
  for (const { path, text } of files) {
    if (!isIntegrationTest(path)) continue;
    const split = signs.split.find((item) => text.includes(item));
    const shown = split === undefined ? shownBy(text, signs.only, helpers) : undefined;
    if (shown !== undefined) found = true;
    const named = split ?? (shown === undefined ? signs.mentions?.find((item) => text.includes(item)) : undefined);
    const lines = macLines(text);
    const read = lines.length === 0 ? undefined : readLine(lines, shown, named);
    if (read !== undefined && "fault" in read) problems.push({ ...problem(REFUSED, read.fault, lines[0]?.line ?? 1), path });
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
