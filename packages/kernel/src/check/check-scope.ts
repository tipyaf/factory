import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import { isNonEmptyString, problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { TreeFile } from "./box-kernel.ts";
import { platformTests, type PlatformSigns } from "./platform-tests.ts";

export const SCOPE_TABLE_PATH = ".factory/check-scope.yaml";

export interface ScopeDocument {
  readonly path: string;
  readonly tests?: readonly string[];
}

export interface ScopeRule {
  readonly ids: readonly string[];
  readonly starts: "always" | "code" | "tests" | readonly string[];
}

export interface ScopeTable {
  readonly documents: readonly ScopeDocument[];
  readonly checks: readonly ScopeRule[];
  readonly platformTests?: PlatformSigns;
}

export interface Change {
  readonly path: string;
  /** `undefined` on the side where the file is absent. */
  readonly oldMode: string | undefined;
  readonly newMode: string | undefined;
}

export type ScopeKind = "document" | "tested-document" | "code";

export interface ScopeFile {
  readonly path: string;
  readonly kind: ScopeKind;
  readonly why: string;
}

export interface ScopeDecision {
  readonly run: boolean;
  readonly why: string;
}

export interface Scope {
  readonly kind: ScopeKind;
  readonly why: string;
  readonly files: readonly ScopeFile[];
  readonly tests: readonly string[];
  readonly checks: readonly (ScopeDecision & { readonly id: string })[];
  readonly problems: readonly Problem[];
}

export interface ScopeInput {
  readonly tableText: string | undefined;
  readonly headTableText: string | undefined;
  readonly changes: readonly Change[] | undefined;
  readonly files: readonly TreeFile[] | undefined;
}

const INVALID = "SCOPE_TABLE_INVALID";
const CHECK_ID = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const ALWAYS_ONLY = ["secrets", "emails", "audit", "gitleaks"];
const PLAIN_MODE = "100644";
const INSTRUCTION_NAMES = ["claude.md", "agents.md", "skill.md"];
const INSTRUCTION_FOLDERS = [".claude", "playbooks"];
const CODE_EXTENSION = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const ONLY_DOCUMENTS = "only documents changed";
const NOT_STARTED = "no changed file starts it";

type Mapping = Readonly<Record<string, unknown>>;
type Report = (message: string, ...at: (string | number)[]) => void;

const isMapping = (value: unknown): value is Mapping => typeof value === "object" && value !== null && !Array.isArray(value);
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const foldersOf = (path: string): string[] => path.split("/").slice(0, -1);

function isFilePath(value: unknown): value is string {
  return typeof value === "string" && value.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** A file, or a folder with `/` at its end. */
function isPlace(value: unknown): value is string {
  return typeof value === "string" && isFilePath(value.endsWith("/") ? value.slice(0, -1) : value);
}

function isPattern(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (!value.startsWith("**/")) return isPlace(value) && !value.includes("*");
  const rest = value.slice(3);
  const name = rest.startsWith("*") ? rest.slice(1) : rest;
  return name !== "" && !/[*/]/.test(name) && (rest.startsWith("*") || isFilePath(name));
}

function matches(pattern: string, path: string): boolean {
  if (pattern.startsWith("**/*")) return nameOf(path).endsWith(pattern.slice(4));
  if (pattern.startsWith("**/")) return nameOf(path) === pattern.slice(3);
  return pattern.endsWith("/") ? path.startsWith(pattern) : path === pattern;
}

function extraKeys(value: Mapping, known: readonly string[], report: Report, ...at: (string | number)[]): void {
  for (const key of Object.keys(value)) if (!known.includes(key)) report(`unknown key \`${key}\``, ...at, key);
}

function readDocuments(value: unknown, report: Report): ScopeDocument[] {
  if (!Array.isArray(value)) {
    report("`documents` must be a list", "documents");
    return [];
  }
  const used = new Set<string>();
  const documents: ScopeDocument[] = [];
  for (const [index, entry] of (value as unknown[]).entries()) {
    const at = ["documents", index] as const;
    if (!isMapping(entry)) {
      report("a document must be a mapping", ...at);
      continue;
    }
    extraKeys(entry, ["path", "tests"], report, ...at);
    const { path, tests } = entry;
    if (!isPlace(path)) report("`path` must be a relative file or folder without `.` or `..`", ...at, "path");
    else if (used.has(path)) report(`the path \`${path}\` is used twice`, ...at, "path");
    const list = Array.isArray(tests) ? (tests as unknown[]) : undefined;
    if (tests !== undefined && list === undefined) report("`tests` must be a list of relative files", ...at, "tests");
    for (const [position, test] of (list ?? []).entries()) if (!isFilePath(test)) report("a test must be a relative file without `.` or `..`", ...at, "tests", position);
    const listed = list?.every(isFilePath) === true ? list : undefined;
    if (!isPlace(path)) continue;
    used.add(path);
    documents.push({ path, ...(listed === undefined ? {} : { tests: listed }) });
  }
  return documents;
}

function readStarts(value: unknown, report: Report, ...at: (string | number)[]): ScopeRule["starts"] | undefined {
  if (value === "always" || value === "code" || value === "tests") return value;
  if (!Array.isArray(value) || value.length === 0) {
    report("`starts` must be `always`, `code`, `tests` or a list of patterns", ...at);
    return undefined;
  }
  const patterns = value as unknown[];
  for (const [index, pattern] of patterns.entries()) if (!isPattern(pattern)) report(typeof pattern === "string" ? `wrong pattern \`${pattern}\`` : "a pattern must be a text", ...at, index);
  return patterns.every(isPattern) ? patterns : undefined;
}

function readChecks(value: unknown, report: Report): ScopeRule[] {
  if (!Array.isArray(value)) {
    report("`checks` must be a list", "checks");
    return [];
  }
  const used = new Set<string>();
  const checks: ScopeRule[] = [];
  for (const [index, entry] of (value as unknown[]).entries()) {
    const at = ["checks", index] as const;
    if (!isMapping(entry)) {
      report("a check must be a mapping", ...at);
      continue;
    }
    extraKeys(entry, ["ids", "starts"], report, ...at);
    const ids = Array.isArray(entry["ids"]) ? (entry["ids"] as unknown[]) : [];
    if (ids.length === 0) report("`ids` must be a list of at least one id", ...at, "ids");
    const read: string[] = [];
    for (const [position, id] of ids.entries()) {
      if (typeof id !== "string" || !CHECK_ID.test(id)) report(typeof id === "string" ? `wrong id \`${id}\`` : "an id must be a text", ...at, "ids", position);
      else if (used.has(id)) report(`the id \`${id}\` is used twice`, ...at, "ids", position);
      else {
        used.add(id);
        read.push(id);
      }
    }
    const starts = readStarts(entry["starts"], report, ...at, "starts");
    if (starts === undefined) continue;
    const bound = read.filter((id) => ALWAYS_ONLY.includes(id));
    if (starts !== "always" && bound.length > 0) report(`\`${bound.join("`, `")}\` accepts \`starts: always\` only`, ...at, "starts");
    checks.push({ ids: read, starts });
  }
  return checks;
}

/** A list of texts, none of them empty: an empty text would be in every file. */
function readTexts(value: unknown, key: string, report: Report): string[] {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.every(isNonEmptyString)) return value;
  report(`\`${key}\` must be a list of texts`, "platform_tests", key);
  return [];
}

function readSigns(value: unknown, report: Report): PlatformSigns | undefined {
  if (value === undefined) return undefined;
  if (!isMapping(value)) {
    report("`platform_tests` must be a mapping", "platform_tests");
    return undefined;
  }
  extraKeys(value, ["only", "helpers", "split", "mentions"], report, "platform_tests");
  const { only, helpers, split, mentions } = value;
  if (only === undefined || (Array.isArray(only) && only.length === 0)) report("`only` must be a list of at least one text", "platform_tests", "only");
  return { only: readTexts(only, "only", report), helpers: readTexts(helpers, "helpers", report), split: readTexts(split, "split", report), ...(mentions === undefined ? {} : { mentions: readTexts(mentions, "mentions", report) }) };
}

/** The table of `text`, or one `SCOPE_TABLE_INVALID` for each fault. */
export function parseScopeTable(text: string): { table: ScopeTable } | { problems: Problem[] } {
  const lines = new LineCounter();
  const document = parseDocument(text, { lineCounter: lines, logLevel: "error" });
  const broken = document.errors[0];
  if (broken !== undefined) return { problems: [problem(INVALID, `not YAML: ${broken.message.split("\n")[0] ?? ""}`, broken.linePos?.[0].line ?? 1)] };
  let value: unknown;
  try {
    value = document.toJS();
  } catch (error) {
    return { problems: [problem(INVALID, `not YAML: ${error instanceof Error ? error.message : String(error)}`, 1)] };
  }
  if (!isMapping(value)) return { problems: [problem(INVALID, "the table must be a mapping", 1)] };

  const problems: Problem[] = [];
  const report: Report = (message, ...at) => {
    // A key that is absent has no node: the nearest node above it gives the line.
    let node: unknown;
    for (let depth = at.length; depth > 0 && node === undefined; depth--) node = document.getIn(at.slice(0, depth), true);
    // The line of a key is its own, not the one of its value.
    const parent: unknown = document.getIn(at.slice(0, -1), true);
    if (isMap(parent)) node = parent.items.find((pair) => isScalar(pair.key) && pair.key.value === at.at(-1))?.key ?? node;
    const start = (node as { range?: readonly number[] } | undefined)?.range?.[0];
    problems.push(problem(INVALID, message, start === undefined ? 1 : lines.linePos(start).line));
  };
  extraKeys(value, ["format", "documents", "checks", "platform_tests"], report);
  if (value["format"] !== 1) report("`format` must be 1", "format");
  const documents = readDocuments(value["documents"], report);
  const checks = readChecks(value["checks"], report);
  const signs = readSigns(value["platform_tests"], report);
  if (problems.length > 0) return { problems };
  return { table: { documents, checks, ...(signs === undefined ? {} : { platformTests: signs }) } };
}

/** The entries of `git diff --raw -z --no-renames`, or `undefined` when one cannot be read. */
export function parseRawDiff(output: string): Change[] | undefined {
  const parts = output.split("\0");
  if (parts.pop() !== "" || parts.length % 2 !== 0) return undefined;
  const mode = (value: string): string | undefined => (value === "000000" ? undefined : value);
  const changes: Change[] = [];
  for (let at = 0; at < parts.length; at += 2) {
    const match = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ [A-Z]$/.exec(parts[at] ?? "");
    const path = parts[at + 1] ?? "";
    if (match === null || path === "") return undefined;
    changes.push({ path, oldMode: mode(match[1] ?? ""), newMode: mode(match[2] ?? "") });
  }
  return changes;
}

/** Why a file is code whatever the table says, else `undefined`. */
export function alwaysCode({ path, oldMode, newMode }: Change): string | undefined {
  if ([oldMode, newMode].some((mode) => mode !== undefined && mode !== PLAIN_MODE)) return "a link, a submodule or an executable file";
  if (/\p{Cc}/u.test(path)) return "a control character is in its path";
  if (INSTRUCTION_NAMES.includes(nameOf(path).toLowerCase())) return "an instruction file of the agents";
  if (foldersOf(path).some((folder) => INSTRUCTION_FOLDERS.includes(folder))) return "in a folder of instructions of the agents";
  if (path.startsWith(".factory/rules/")) return "a rule of the factory";
  if (path === SCOPE_TABLE_PATH) return "the table of the check scope";
  return CODE_EXTENSION.test(path) ? "a source file" : undefined;
}

/** The tests whose text names the document, or the first other file of the tests that does. */
export function documentReaders(path: string, files: readonly TreeFile[]): { tests: string[] } | { code: string } {
  const name = nameOf(path);
  const folder = foldersOf(path).at(-1);
  const shared = files.some((file) => file.path !== path && nameOf(file.path) === name);
  const names = shared && folder !== undefined ? [name, folder] : [name];
  const isTest = (file: string): boolean => nameOf(file).includes(".test.");
  const readers = files
    .filter((file) => (isTest(file.path) || foldersOf(file.path).includes("test")) && names.every((part) => file.text.includes(part)))
    .map((file) => file.path)
    .sort();
  const other = readers.find((file) => !isTest(file));
  return other === undefined ? { tests: readers } : { code: other };
}

interface Judged extends ScopeFile {
  readonly tests: readonly string[];
}

function judge(change: Change, table: ScopeTable, files: readonly TreeFile[], plain: ReadonlySet<string>, macOs: ReadonlySet<string>): Judged {
  const { path } = change;
  const code = (why: string): Judged => ({ path, kind: "code", why, tests: [] });
  const forced = alwaysCode(change);
  if (forced !== undefined) return code(forced);
  const [entry] = table.documents
    .filter((document) => (document.path.endsWith("/") ? path.startsWith(document.path) : path === document.path))
    .sort((left, right) => right.path.length - left.path.length);
  if (entry === undefined) return code("no entry of `documents` covers it");
  const readers = entry.tests === undefined ? documentReaders(path, files) : { tests: entry.tests };
  if ("code" in readers) return code(`read by ${readers.code}, which is not a test`);

  for (const test of readers.tests) {
    if (!plain.has(test)) return code(`its test ${test} is not a file of the head`);
    if (macOs.has(test)) return code(`its test ${test} needs another platform`);
  }
  if (readers.tests.length === 0) return { path, kind: "document", why: "no test reads it", tests: [] };
  return { path, kind: "tested-document", why: "tests read it", tests: readers.tests };
}

function start(rule: ScopeRule, kind: ScopeKind, changed: readonly ScopeFile[], unmatched: string | undefined): ScopeDecision {
  const skipped = { run: false, why: changed.some((file) => file.kind === "code") ? NOT_STARTED : ONLY_DOCUMENTS };
  const { starts } = rule;
  if (starts === "always") return { run: true, why: "it always runs" };
  if (starts === "code") return kind === "code" ? { run: true, why: "code changed" } : skipped;
  if (starts === "tests") return kind === "document" ? skipped : { run: true, why: "code or a tested document changed" };
  const found = changed.find((file) => starts.some((pattern) => matches(pattern, file.path)));
  if (found !== undefined) return { run: true, why: `${found.path} matches a pattern` };
  return unmatched === undefined ? skipped : { run: true, why: `no pattern of the table matches ${unmatched}` };
}

function highest(files: readonly ScopeFile[]): ScopeKind {
  if (files.some((file) => file.kind === "code")) return "code";
  return files.some((file) => file.kind === "tested-document") ? "tested-document" : "document";
}

function headProblems({ changes, headTableText }: ScopeInput): Problem[] {
  if (headTableText === undefined || changes?.some((change) => change.path === SCOPE_TABLE_PATH) !== true) return [];
  const read = parseScopeTable(headTableText);
  return "problems" in read ? read.problems.map((item) => ({ ...item, path: SCOPE_TABLE_PATH })) : [];
}

/** What a change is and which checks it needs, by the table of the base commit. */
export function decideScope(input: ScopeInput): Scope {
  const { tableText, changes, files } = input;
  const problems = headProblems(input);
  const read = tableText === undefined ? undefined : parseScopeTable(tableText);
  const table = read !== undefined && "table" in read ? read.table : undefined;
  const ids = table?.checks.flatMap((rule) => rule.ids.map((id) => ({ id, rule }))) ?? [];
  const everything = (why: string): Scope => ({
    kind: "code",
    why,
    files: (changes ?? []).map(({ path }) => ({ path, kind: "code", why })),
    tests: [],
    checks: ids.map(({ id }) => ({ id, run: true, why })),
    problems,
  });
  if (table === undefined) return everything(`the base has no ${read === undefined ? "readable" : "valid"} ${SCOPE_TABLE_PATH}`);
  if (changes === undefined) return everything("the changes cannot be read");
  if (changes.length === 0) return everything("there is no change");
  if (files === undefined) return everything("the tree of the head cannot be read");

  const plain = files.filter((file) => file.mode.startsWith("100"));
  const computed = table.platformTests === undefined ? { tests: [], problems: [] } : platformTests(plain, table.platformTests);
  const [doubt] = computed.problems;
  if (doubt !== undefined) return everything(doubt.path === undefined ? doubt.message : `${doubt.path}:${String(doubt.line)}: ${doubt.message}`);

  const paths = new Set(plain.map((file) => file.path));
  const macOs = new Set(computed.tests.map((test) => test.path));
  const judged = changes.map((change) => judge(change, table, files, paths, macOs));
  const kind = highest(judged);
  const first = judged.find((file) => file.kind === kind);
  const unmatched = judged.find(
    (file) => file.kind === "code" && !table.checks.some(({ starts }) => typeof starts !== "string" && starts.some((pattern) => matches(pattern, file.path))),
  );
  return {
    kind,
    why: `${first?.path ?? ""}: ${first?.why ?? ""}`,
    files: judged.map(({ path, kind: of, why }) => ({ path, kind: of, why })),
    tests: [...new Set(judged.flatMap((file) => file.tests))].sort(),
    checks: ids.map(({ id, rule }) => ({ id, ...start(rule, kind, judged, unmatched?.path) })),
    problems,
  };
}

/** The decision on one check; a check the table does not have runs. */
export function scopeCheck(scope: Pick<Scope, "checks">, id: string): ScopeDecision {
  const found = scope.checks.find((check) => check.id === id);
  return found === undefined ? { run: true, why: `the table has no check ${id}` } : { run: found.run, why: found.why };
}
