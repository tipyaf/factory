import { createHash } from "node:crypto";
import type { RateWindow, RunStatus, Tokens } from "@factory/kernel/src/measure/claude-code-output.ts";
import type { RunContext, RunRecord } from "@factory/kernel/src/measure/record.ts";
import { findHeadings, type Problem } from "@factory/kernel/src/spec/read.ts";
import { readLoopConfig } from "@factory/kernel/src/story/config.ts";
import { parse } from "yaml";
import { isNormalizedAbsolute } from "./data-path.ts";

export interface Command {
  readonly name: string;
  readonly arguments: readonly string[];
  /** True for a command that takes `--digest` and `--since`. */
  readonly digest?: boolean;
  /** True for a command that takes `--open`. */
  readonly open?: boolean;
  /** True for a command that takes `--by-model`. */
  readonly byModel?: boolean;
}

export interface Digest {
  /** Null without `--since`. */
  readonly since: string | null;
}

export type CommandLine =
  | { readonly ok: true; readonly name: string; readonly json: boolean; readonly data: string | null; readonly values: readonly string[]; readonly digest?: Digest; readonly open?: true; readonly byModel?: true }
  | { readonly ok: false; readonly json: boolean; readonly problem: Problem };

export interface Outcome {
  /** The fields of the JSON document beside `problems`. */
  readonly values: Readonly<Record<string, unknown>>;
  /** The result as text, without a line end; empty when there is none. */
  readonly text: string;
  readonly problems: readonly Problem[];
}

export interface Output {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: 0 | 1 | 2;
}

/** The codes of wrong usage and of an internal error (CODE-002). */
const STATUS_TWO = new Set(["USAGE", "INTERNAL"]);

const OPTIONS = new Set(["--json", "--data", "--digest", "--since", "--open", "--by-model"]);
/** The options that the next argument belongs to. */
const VALUED = new Set(["--data", "--since"]);
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** A date and a time with its zone; `Date.parse` alone would take 30 February as a day of March. */
function isIsoTime(value: string): boolean {
  const day = ISO_TIME.exec(value)?.[1];
  return day !== undefined && !Number.isNaN(Date.parse(value)) && new Date(day).toISOString().startsWith(day);
}

/** Why the command takes not these options; null when it does. */
function optionRefusal({ name, digest, open, byModel }: Command, seen: ReadonlySet<string>): string | null {
  if ((seen.has("--digest") || seen.has("--since")) && digest !== true) return `${name} takes no --digest and no --since`;
  if (seen.has("--since") && !seen.has("--digest")) return "--since needs --digest";
  if (seen.has("--open") && open !== true) return `${name} takes no --open`;
  if (seen.has("--by-model") && byModel !== true) return `${name} takes no --by-model`;
  return seen.has("--by-model") && seen.has("--open") ? "--by-model takes no --open" : null;
}

export function parseCommandLine(argv: readonly string[], commands: readonly Command[]): CommandLine {
  const json = argv.includes("--json");
  const usage = (message: string): CommandLine => ({ ok: false, json, problem: { code: "USAGE", message, line: 1 } });
  const words: string[] = [];
  const seen = new Set<string>();
  let data: string | null = null;
  let since: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    if (!argument.startsWith("-")) {
      words.push(argument);
      continue;
    }
    if (!OPTIONS.has(argument)) return usage(`unknown option ${argument}`);
    if (seen.has(argument)) return usage(`${argument} is given twice`);
    seen.add(argument);
    if (argument === "--data") {
      index += 1;
      const value = argv[index];
      if (value === undefined || value === "" || value.startsWith("-")) return usage("--data needs a folder");
      data = value;
    }
    if (argument === "--since") {
      index += 1;
      const value = argv[index];
      if (value === undefined || !isIsoTime(value)) return usage("--since needs an ISO time, such as 2026-01-31T00:00:00Z");
      since = value;
    }
  }
  const [name, ...values] = words;
  if (name === undefined) return usage("a command is needed");
  const command = commands.find((candidate) => candidate.name === name);
  if (command === undefined) return usage(`unknown command ${name}`);
  if (values.length !== command.arguments.length) {
    return usage(`${name} takes ${String(command.arguments.length)} arguments, not ${String(values.length)}`);
  }
  const refusal = optionRefusal(command, seen);
  if (refusal !== null) return usage(refusal);
  const digest = seen.has("--digest") ? { digest: { since } } : {};
  const open = seen.has("--open") ? { open: true as const } : {};
  const byModel = seen.has("--by-model") ? { byModel: true as const } : {};
  return { ok: true, name, json, data, values, ...digest, ...open, ...byModel };
}

/** The command an argument list names, also when the list is refused. */
export function namedCommand<C extends Command>(argv: readonly string[], commands: readonly C[]): C | undefined {
  const name = argv.find((argument, index) => !argument.startsWith("-") && !VALUED.has(argv[index - 1] ?? ""));
  return commands.find((command) => command.name === name);
}

export function internalProblem(errorCode: unknown): Problem {
  const code = typeof errorCode === "string" || typeof errorCode === "number" ? String(errorCode) : "unknown";
  return { code: "INTERNAL", message: `unexpected error, code ${code}`, line: 1 };
}

/** Text from outside, such as a file name, as one line that cannot drive a terminal. */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (found) => `\\u{${(found.codePointAt(0) ?? 0).toString(16)}}`);
}

function problemLine({ path, line, code, message }: Problem): string {
  const place = path === undefined ? "" : `${path}:${String(line)} `;
  return `${printable(`${place}${code} ${message}`)}\n`;
}

export function outputOf(json: boolean, { values, text, problems }: Outcome): Output {
  const document = `${JSON.stringify({ ...values, problems })}\n`;
  const plain = text === "" ? "" : `${text}\n`;
  return {
    stdout: json ? document : plain,
    stderr: problems.map(problemLine).join(""),
    status: problems.some(({ code }) => STATUS_TWO.has(code)) ? 2 : problems.length > 0 ? 1 : 0,
  };
}

const MAXIMUM_BYTES = 1024 * 1024;
export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

type Parsed<T> = ({ readonly ok: true } & T) | { readonly ok: false; readonly problems: readonly Problem[] };

function refused(code: string, message: string): { readonly ok: false; readonly problems: readonly Problem[] } {
  return { ok: false, problems: [{ code, message, line: 1 }] };
}

function isMap(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnly(map: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  return Object.keys(map).every((key) => keys.includes(key));
}

/** The document of a YAML text, or undefined when the text is too long or not YAML. */
function yamlOf(text: string): unknown {
  if (Buffer.byteLength(text) > MAXIMUM_BYTES) return undefined;
  try {
    return parse(text, { logLevel: "error" });
  } catch {
    return undefined;
  }
}

function pathOfItem(item: unknown): string | undefined {
  if (!isMap(item) || !hasOnly(item, ["path"])) return undefined;
  const path = item["path"];
  return typeof path === "string" && isNormalizedAbsolute(path) ? path : undefined;
}

export function parseCheckoutList(text: string): Parsed<{ readonly paths: readonly string[] }> {
  const invalid = () => refused("LIST_INVALID", "the list must hold `format: 1` and `checkouts`, a list of `{ path }` with absolute normalized paths");
  const document = yamlOf(text);
  if (!isMap(document) || !hasOnly(document, ["format", "checkouts"]) || document["format"] !== 1) return invalid();
  const items = document["checkouts"];
  if (!Array.isArray(items)) return invalid();
  const paths = items.map(pathOfItem).filter((path) => path !== undefined);
  if (paths.length !== items.length) return invalid();
  if (paths.length === 0) return refused("LIST_EMPTY", "the list names no checkout");
  if (new Set(paths).size !== paths.length) return refused("LIST_DUPLICATE", "the list names a checkout twice");
  return { ok: true, paths };
}

export function parseProject(text: string): Parsed<{ readonly id: string; readonly mainBranch: string }> {
  const document = yamlOf(text);
  const project = isMap(document) ? document["project"] : undefined;
  const id = isMap(project) ? project["id"] : undefined;
  if (typeof id !== "string" || !PROJECT_ID.test(id)) {
    return refused("PROJECT_ID_INVALID", `\`project.id\` must match ${PROJECT_ID.source}, in a YAML file of 1 MiB at most`);
  }
  return { ok: true, id, mainBranch: mainBranchOf(project) };
}

/** `readLoopConfig` gets the branch alone: its parser would print a warning that quotes the file. */
function mainBranchOf(project: unknown): string {
  const repositories = isMap(project) ? project["repositories"] : undefined;
  const first: unknown = Array.isArray(repositories) ? repositories[0] : undefined;
  const branch = isMap(first) ? first["main_branch"] : undefined;
  const alone = typeof branch === "string" ? { project: { repositories: [{ main_branch: branch }] } } : {};
  return readLoopConfig(JSON.stringify(alone)).mainBranch;
}

/** The exit status of a `show-ref --verify --quiet` that failed: 1 is the only one for a missing ref. */
export function refState(status: number | null): "absent" | "failed" {
  return status === 1 ? "absent" : "failed";
}

export const RECORD_KINDS = ["amendments", "corrections", "gates", "overrides", "questions", "runs", "steps", "times"] as const;

export type RecordKind = (typeof RECORD_KINDS)[number];

export interface RecordLine {
  readonly sha256: string;
  readonly text: string;
  readonly line: number;
  readonly at: string;
  readonly level: string;
  readonly target: string | null;
}

const MALFORMED = {
  size: "the line is over 1 MiB",
  encoding: "the line is not UTF-8",
  json: "the line is not JSON",
  object: "the line is not a JSON object",
  at: "`at` is not a UTC time as toISOString() writes it, or in whole seconds",
  level: "`level` is not a non-empty text",
  target: "`target` is not a non-empty text",
  record: "`record` is not `question` or `answer`",
} as const;

type Fields = Pick<RecordLine, "text" | "at" | "level" | "target">;

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const time = new Date(value);
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
}

/** A record written by hand may give whole seconds: every reader gets the form of toISOString(), the line keeps its text. */
function withMilliseconds(at: unknown): unknown {
  return typeof at === "string" ? at.replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})Z$/, "$1.000Z") : at;
}

function fieldsOf(kind: RecordKind, bytes: Uint8Array): Fields | keyof typeof MALFORMED {
  if (bytes.length > MAXIMUM_BYTES) return "size";
  let text: string;
  try {
    // A byte order mark is kept, so that JSON.parse refuses it.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return "encoding";
  }
  if (text.endsWith("\r")) return "json";
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "json";
  }
  if (!isMap(value)) return "object";
  const { level, record } = value;
  const at = withMilliseconds(value["at"]);
  if (!isTime(at)) return "at";
  if (!isText(level)) return "level";
  if (kind === "questions" && record !== "question" && record !== "answer") return "record";
  const target = value["target"] ?? null;
  if (isText(target)) return { text, at, level, target };
  return target === null && kind === "questions" && record === "answer" ? { text, at, level, target } : "target";
}

function linesOf(bytes: Uint8Array): Uint8Array[] {
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let end = bytes.indexOf(10); end >= 0; end = bytes.indexOf(10, start)) {
    lines.push(bytes.subarray(start, end));
    start = end + 1;
  }
  lines.push(bytes.subarray(start));
  return lines;
}

function isBlank(line: Uint8Array): boolean {
  return line.every((byte) => byte === 32 || byte === 9);
}

export function parseStateFile({ kind, path, bytes }: { readonly kind: RecordKind; readonly path: string; readonly bytes: Uint8Array }): {
  readonly lines: RecordLine[];
  readonly problems: Problem[];
} {
  const lines: RecordLine[] = [];
  const problems: Problem[] = [];
  linesOf(bytes).forEach((raw, index) => {
    if (isBlank(raw)) return;
    const line = index + 1;
    const fields = fieldsOf(kind, raw);
    if (typeof fields === "string") problems.push({ code: "RECORD_MALFORMED", message: MALFORMED[fields], line, path });
    else lines.push({ sha256: createHash("sha256").update(raw).digest("hex"), line, ...fields });
  });
  return { lines, problems };
}

/** A record of the copy; `text` is its line. */
export interface RecordRow {
  readonly id: number;
  readonly at: string;
  readonly target: string | null;
  readonly text: string;
  readonly onMain: boolean;
}

export interface GateDetail {
  readonly stage: string;
  readonly result: string;
  readonly overridden: boolean;
  readonly problem_codes: readonly string[];
  readonly verifier: readonly { readonly id: string; readonly verdict: string }[] | null;
}

export interface StepDetail {
  readonly step: string;
  readonly kind: string | null;
  readonly stage: string | null;
  readonly result: string | null;
  readonly verdict: string | null;
  readonly n: number | null;
  readonly attempt: number | null;
  readonly run_id: string | null;
}

const WORD = /^[a-z][a-z0-9_-]{0,63}$/;
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const RUN_ID = /^run-\d{8}T\d{9}Z-\d{4}$/;
const ENGINE_VERSION = /^\d+(\.\d+){0,3}$/;

type Json = Readonly<Record<string, unknown>>;

function fieldsOfRow({ text }: RecordRow): Json {
  try {
    const value: unknown = JSON.parse(text);
    return isMap(value) ? value : {};
  } catch {
    return {};
  }
}

function shaped(value: unknown, shape: RegExp): string | null {
  return typeof value === "string" && shape.test(value) ? value : null;
}

function word(value: unknown): string | null {
  return shaped(value, WORD);
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** An amount or an explicit null; undefined when the field is missing or has another form. */
function neededAmount(value: unknown): number | null | undefined {
  return value === null ? null : (amount(value) ?? undefined);
}

function tokensOf(value: unknown): Tokens | null {
  if (!isMap(value)) return null;
  const input = count(value["input"]);
  const cache_write_5m = count(value["cache_write_5m"]);
  const cache_write_1h = count(value["cache_write_1h"]);
  const cache_read = count(value["cache_read"]);
  const output = count(value["output"]);
  if (input === null || cache_write_5m === null || cache_write_1h === null || cache_read === null || output === null) return null;
  return { input, cache_write_5m, cache_write_1h, cache_read, output };
}

/** Only the peak is read; the other fields hold nothing. */
function contextOf(value: unknown): RunContext | null {
  const peak = isMap(value) ? count(value["peak"]) : null;
  return peak === null ? null : { window: null, turns: 0, peak, peak_turn: null, drops: 0, compact_events: 0, series: [], series_step: 1 };
}

function rateLimitOf(value: unknown): RateWindow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (!isMap(item)) return [];
    const { window, utilization, resets_at } = item;
    return [{ window: word(window) ?? "unknown", utilization: amount(utilization), resets_at: isTime(resets_at) ? resets_at : null }];
  });
}

/** A name of a run that is not a word is still one: it reads as `unknown`. */
function nameOf(value: unknown): string | null {
  return isText(value) ? (word(value) ?? "unknown") : null;
}

/** The fields of a run that the report and the views read; no free text. */
export function parseRun(row: RecordRow): RunRecord | null {
  return runOf(row, word);
}

/** A run of the usage report, which counts it also when its step or agent is not a word. */
export function parseUsageRun(row: RecordRow): RunRecord | null {
  return runOf(row, nameOf);
}

function runOf(row: RecordRow, name: (value: unknown) => string | null): RunRecord | null {
  const fields = fieldsOfRow(row);
  const { at, target } = row;
  const run_id = shaped(fields["run_id"], RUN_ID);
  const step = name(fields["step"]);
  const agent = name(fields["agent"]);
  const attempt = count(fields["attempt"]);
  const tokens = tokensOf(fields["tokens"]);
  const status = word(fields["status"]);
  const cost_computed = neededAmount(fields["cost_computed"]);
  const cost_reported = neededAmount(fields["cost_reported"]);
  const duration_ms = neededAmount(fields["duration_ms"]);
  if (target === null || run_id === null || step === null || agent === null || attempt === null || tokens === null || status === null) return null;
  if (cost_computed === undefined || cost_reported === undefined || duration_ms === undefined) return null;
  const reason = fields["reason"];
  const code = isMap(reason) ? word(reason["code"]) : null;
  const context = contextOf(fields["context"]);
  const rate_limit = rateLimitOf(fields["rate_limit"]);
  return {
    run_id,
    at,
    level: "",
    target,
    step,
    agent,
    attempt,
    engine: "claude-code",
    engine_version: shaped(fields["engine_version"], ENGINE_VERSION),
    models: {},
    requested_model: word(fields["requested_model"]),
    effort: word(fields["effort"]),
    tokens,
    duration_ms,
    turns: count(fields["turns"]),
    cost_reported,
    cost_computed,
    status: status as RunStatus,
    raw_ref: "",
    ...(code === null ? {} : { reason: { code, message: "" } }),
    ...(context === null ? {} : { context }),
    ...(rate_limit.length === 0 ? {} : { rate_limit }),
  };
}

function verdictsOf(verifier: unknown): GateDetail["verifier"] {
  const items: unknown = isMap(verifier) ? verifier["items"] : undefined;
  if (!Array.isArray(items)) return null;
  return items.flatMap((item: unknown) => {
    const id = isMap(item) ? word(item["id"]) : null;
    const verdict = isMap(item) ? word(item["verdict"]) : null;
    return id === null || verdict === null ? [] : [{ id, verdict }];
  });
}

export function parseGate(row: RecordRow): GateDetail | null {
  const fields = fieldsOfRow(row);
  const stage = word(fields["stage"]);
  const result = word(fields["result"]);
  const { overridden, problems } = fields;
  if (stage === null || result === null || typeof overridden !== "boolean" || !Array.isArray(problems)) return null;
  const problem_codes = problems.flatMap((item: unknown) => {
    const code = isMap(item) ? shaped(item["code"], CODE) : null;
    return code === null ? [] : [code];
  });
  return { stage, result, overridden, problem_codes, verifier: verdictsOf(fields["verifier"]) };
}

export function parseStep(row: RecordRow): StepDetail | null {
  const fields = fieldsOfRow(row);
  const step = word(fields["step"]);
  if (step === null) return null;
  return {
    step,
    kind: word(fields["kind"]),
    stage: word(fields["stage"]),
    result: word(fields["result"]),
    verdict: word(fields["verdict"]),
    n: count(fields["n"]),
    attempt: count(fields["attempt"]),
    run_id: shaped(fields["run_id"], RUN_ID),
  };
}

const REQUEST = /^REQ-\d{3,}$/;
const REASON = /^[a-z][a-z-]{0,63}$/;
const OUTCOMES = ["idle", "stopped", "refused", "max-starts", "lost", "updated"];

export interface PlanEntry {
  /** Null when it has not its form. */
  readonly request: string | null;
  /** Undefined when it has not its form; null when the plan names none. */
  readonly stage: string | null | undefined;
  readonly decision: string | null;
  readonly reasons: readonly { readonly code: string; readonly ignored: boolean }[];
}

export interface ScheduleRead {
  readonly outcome: string;
  /** In milliseconds. */
  readonly pausedUntil: number | null;
  readonly codes: readonly string[];
  readonly started: readonly string[];
  readonly plan: readonly PlanEntry[] | null;
}

function documentOf(text: string): Json | null {
  try {
    const value: unknown = JSON.parse(text.trim().split("\n").at(-1) ?? "");
    return isMap(value) ? value : null;
  } catch {
    return null;
  }
}

function listOf(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isMap) : [];
}

function codesOf(problems: unknown): string[] {
  return listOf(problems).flatMap((item) => shaped(item["code"], CODE) ?? []);
}

/** The codes of the problems of a JSON document of this package; null when it cannot be read. */
export function parseProblemCodes(text: string): string[] | null {
  const document = documentOf(text);
  return document === null ? null : codesOf(document["problems"]);
}

function planEntryOf(entry: Json): PlanEntry {
  const reasons = listOf(entry["reasons"]).flatMap((item) => {
    const code = shaped(item["code"], REASON);
    const detail = item["detail"];
    return code === null ? [] : [{ code, ignored: typeof detail === "string" && detail.endsWith("(ignored)") }];
  });
  const stage = entry["stage"] === null ? null : (word(entry["stage"]) ?? undefined);
  return { request: shaped(entry["request"], REQUEST), stage, decision: word(entry["decision"]), reasons };
}

/** The result of `fx schedule run --json`: only fields of a known form are kept. */
export function parseScheduleResult(text: string): ScheduleRead {
  const document = documentOf(text);
  const outcome = document?.["outcome"];
  if (document === null || typeof outcome !== "string" || !OUTCOMES.includes(outcome)) {
    return { outcome: "unreadable", pausedUntil: null, codes: [], started: [], plan: null };
  }
  const { pausedUntil, plan } = document;
  const entries = isMap(plan) ? plan["entries"] : undefined;
  return {
    outcome,
    pausedUntil: isTime(pausedUntil) ? Date.parse(pausedUntil) : null,
    codes: codesOf(document["problems"]),
    started: listOf(document["started"]).flatMap((item) => shaped(item["request"], REQUEST) ?? []),
    plan: Array.isArray(entries) ? listOf(entries).map(planEntryOf) : null,
  };
}

/** What the service keeps when it replaces itself with the new code. */
export interface Carried {
  readonly pid: number;
  readonly endedAt: number | null;
  readonly outcome: string | null;
  readonly pausedUntil: number | null;
  readonly refusals: number;
  readonly seenByRun: string;
  readonly refusedRun: string | null;
  readonly copiedAt: number | null;
  readonly seenByCopy: string | null;
  readonly refusedCopy: readonly (readonly [string, string | null])[];
  readonly waits: readonly (readonly [string, string])[];
  readonly nothing: boolean;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function pairsOf(value: unknown): [string, unknown][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((pair: unknown): [string, unknown][] => (Array.isArray(pair) && typeof pair[0] === "string" ? [[pair[0], pair[1]]] : []));
}

/** Null when this process handed nothing over. */
export function parseCarried(text: string, pid: number): Carried | null {
  const document = documentOf(text);
  if (document?.["pid"] !== pid) return null;
  return {
    pid,
    endedAt: numberOrNull(document["endedAt"]),
    outcome: textOrNull(document["outcome"]),
    pausedUntil: numberOrNull(document["pausedUntil"]),
    refusals: numberOrNull(document["refusals"]) ?? 0,
    seenByRun: textOrNull(document["seenByRun"]) ?? "",
    refusedRun: textOrNull(document["refusedRun"]),
    copiedAt: numberOrNull(document["copiedAt"]),
    seenByCopy: textOrNull(document["seenByCopy"]),
    refusedCopy: pairsOf(document["refusedCopy"]).map(([command, line]) => [command, textOrNull(line)] as const),
    waits: pairsOf(document["waits"]).flatMap(([request, what]) => (typeof what === "string" ? [[request, what] as const] : [])),
    nothing: document["nothing"] === true,
  };
}

export type UnreadReason ="link" | "too-large" | "invalid" | "unreadable";

/** What a path of a spec file is, its last link not followed. */
export type SpecEntry = { readonly kind: "file" | "folder" | "link" | "other"; readonly size: number } | { readonly kind: "unreadable" };

/** Why a path cannot be taken as the file or folder that is wanted; null when it can. */
export function specRefusal(entry: SpecEntry, wanted: "file" | "folder"): UnreadReason | null {
  if (entry.kind === "unreadable" || entry.kind === "link") return entry.kind;
  if (entry.kind !== wanted) return "invalid";
  return wanted === "file" && entry.size > MAXIMUM_BYTES ? "too-large" : null;
}

function frontMatterOf(text: string): { readonly fields: Json; readonly body: string } | null {
  const lines = text.split(/\r?\n/);
  const closing = lines.indexOf("---", 1);
  if (lines[0] !== "---" || closing === -1) return null;
  const fields = yamlOf(lines.slice(1, closing).join("\n"));
  return isMap(fields) ? { fields, body: lines.slice(closing + 1).join("\n") } : null;
}

export interface RequestFields {
  readonly type: string | null;
  readonly components: readonly string[];
}

/** The fields of a `request.md` that the groups use; null when it is not front matter. */
export function parseRequestFile(text: string): RequestFields | null {
  const file = frontMatterOf(text);
  if (file === null) return null;
  const { type, components } = file.fields;
  return { type: word(type), components: Array.isArray(components) ? components.map((name: unknown) => word(name) ?? "unknown") : [] };
}

export interface StoryFields {
  readonly component: string | null;
  readonly files: number | null;
  readonly criteria: number | null;
}

export function parseStoryFile(text: string): StoryFields | null {
  const file = frontMatterOf(text);
  if (file === null) return null;
  const { component, predicted_files } = file.fields;
  return {
    component: word(component),
    files: Array.isArray(predicted_files) ? predicted_files.length : null,
    criteria: findHeadings(file.body.split("\n"), 0).filter(({ level, text }) => level === 3 && /^AC-\d+\b/.test(text)).length,
  };
}

/** The stack of each component of a project file; null when it is not a YAML mapping. */
export function parseStacks(text: string): Readonly<Record<string, string>> | null {
  const document = yamlOf(text);
  if (!isMap(document)) return null;
  const components = document["components"];
  if (!isMap(components)) return {};
  return Object.fromEntries(
    Object.entries(components).flatMap(([name, component]) => {
      const profile = isMap(component) ? component["stack_profile"] : undefined;
      const stack = typeof profile === "string" ? word(/([^/]*)\.yaml$/.exec(profile)?.[1]) : null;
      return word(name) === null || stack === null ? [] : [[name, stack]];
    }),
  );
}

/** A line of the copy with its project. */
export interface LedgerRow {
  readonly project: string;
  readonly text: string;
}

export interface LedgerRows {
  readonly runs: readonly LedgerRow[];
  readonly gates: readonly LedgerRow[];
  readonly overrides: readonly LedgerRow[];
  readonly corrections: readonly LedgerRow[];
  readonly steps: readonly LedgerRow[];
}

interface LedgerRecord {
  readonly project: string;
  /** The first 12 characters of the sha256 of the line. */
  readonly hash: string;
  readonly at: string;
  readonly target: string;
}

export interface LedgerRun extends LedgerRecord {
  readonly run_id: string | null;
  /** As written, only to be compared: it is never printed. */
  readonly step: string | null;
  readonly agent: string;
  readonly model: string | null;
  readonly status: string;
  readonly code: string | null;
}

export interface LedgerGate extends LedgerRecord {
  readonly stage: string;
  readonly result: string;
  readonly overridden: boolean;
  readonly code: string | null;
}

export interface LedgerOverride extends LedgerRecord {
  readonly stage: string;
}

export interface LedgerCorrection extends LedgerRecord {
  readonly cause: string;
  readonly commit: string | null;
  /** Null without `closes`. */
  readonly closes: string | null;
}

export interface LedgerStep extends LedgerRecord {
  readonly step: string;
  readonly kind: string | null;
  readonly code: string | null;
  readonly run_id: string | null;
  /** The class of each finding, in their order. */
  readonly findings: readonly string[];
}

export interface LedgerRecords {
  readonly runs: readonly LedgerRun[];
  readonly gates: readonly LedgerGate[];
  readonly overrides: readonly LedgerOverride[];
  readonly corrections: readonly LedgerCorrection[];
  readonly steps: readonly LedgerStep[];
}

const COMMIT_NAME = /^[0-9a-f]{7,64}$/i;

function firstCode(problems: unknown): string | null {
  if (!Array.isArray(problems)) return null;
  for (const item of problems as readonly unknown[]) {
    const code = isMap(item) ? shaped(item["code"], CODE) : null;
    if (code !== null) return code;
  }
  return null;
}

function ledgerList<T>(rows: readonly LedgerRow[], parseFields: (row: RecordRow, fields: Json) => T | null): (LedgerRecord & T)[] {
  return rows.flatMap(({ project, text }) => {
    const fields = fieldsOfRow({ id: 0, at: "", target: null, text, onMain: false });
    const { at, target } = fields;
    if (!isTime(at) || !isText(target)) return [];
    const parsed = parseFields({ id: 0, at, target, text, onMain: false }, fields);
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 12);
    return parsed === null ? [] : [{ ...parsed, project, hash, at, target }];
  });
}

/** The fields of the records that the ledger reads; no free text. */
export function parseLedger(rows: LedgerRows): LedgerRecords {
  return {
    // A run or a gate is an error also without the measures and lists that the views need.
    runs: ledgerList(rows.runs, (_, fields) => {
      const { step, reason } = fields;
      return {
        run_id: shaped(fields["run_id"], RUN_ID),
        step: isText(step) ? step : null,
        agent: nameOf(fields["agent"]) ?? "unknown",
        status: nameOf(fields["status"]) ?? "unknown",
        model: word(fields["requested_model"]),
        code: isMap(reason) ? word(reason["code"]) : null,
      };
    }),
    gates: ledgerList(rows.gates, (_, fields) => {
      const stage = word(fields["stage"]);
      const result = word(fields["result"]);
      const { overridden, problems } = fields;
      if (stage === null || result === null || typeof overridden !== "boolean") return null;
      return { stage, result, overridden, code: firstCode(problems) };
    }),
    overrides: ledgerList(rows.overrides, (_, fields) => {
      const stage = word(fields["stage"]);
      return stage === null ? null : { stage };
    }),
    corrections: ledgerList(rows.corrections, (_, fields) => {
      const { closes } = fields;
      return {
        cause: word(fields["cause"]) ?? "unknown",
        commit: shaped(fields["commit"], COMMIT_NAME),
        closes: closes === undefined || closes === null ? null : typeof closes === "string" ? closes : "",
      };
    }),
    steps: ledgerList(rows.steps, (row, fields) => {
      const step = parseStep(row);
      if (step === null) return null;
      const { findings } = fields;
      return {
        step: step.step,
        kind: step.kind,
        run_id: step.run_id,
        code: firstCode(fields["problems"]),
        findings: Array.isArray(findings) ? findings.map((item: unknown) => (isMap(item) ? word(item["class"]) : null) ?? "unknown") : [],
      };
    }),
  };
}
