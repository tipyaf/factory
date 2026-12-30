import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { Envelope, NotDisplayed, OpenFinding, Review, ReviewRecord, ReviewResult, Seen } from "./review-shape.ts";

/** Why a state record is broken, else `undefined`. */
export function recordFaults(base: string | undefined, head: string | undefined): string | undefined {
  if (head === undefined) return base === undefined ? undefined : "the file is removed";
  const lines = (text: string): string[] => {
    const all = text.split("\n");
    if (all.at(-1) === "") all.pop();
    return all;
  };
  const isObject = (line: string): boolean => {
    try {
      const value: unknown = JSON.parse(line);
      return typeof value === "object" && value !== null && !Array.isArray(value);
    } catch {
      return false;
    }
  };
  const left = new Map<string, number>();
  for (const [index, line] of lines(head).entries()) {
    if (!isObject(line)) return `line ${String(index + 1)} is not a JSON object`;
    left.set(line, (left.get(line) ?? 0) + 1);
  }
  for (const [index, line] of lines(base ?? "").entries()) {
    const copies = left.get(line) ?? 0;
    if (copies === 0) return `line ${String(index + 1)} of the merge base is lost or changed`;
    left.set(line, copies - 1);
  }
  return undefined;
}

export interface ChangedLine {
  readonly line: number;
  readonly text: string;
}

export interface ChangedLines {
  readonly added: readonly ChangedLine[];
  readonly removed: readonly ChangedLine[];
}

export interface DisplayedInput {
  readonly logs: readonly string[];
  readonly files: readonly { readonly path: string; readonly read: string }[];
  readonly changed: ReadonlyMap<string, ChangedLines>;
}

const LINE_LEAST = 12;
// By its code, so that no control character is in the source.
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

type Json = Readonly<Record<string, unknown>>;

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** The events of one log, and whether its last line is cut; `undefined` when another line is not JSON. */
export function logEvents(log: string): { events: Json[]; cut: boolean } | undefined {
  const lines = log.split("\n").filter((line) => line.trim() !== "");
  const events: Json[] = [];
  for (const [index, line] of lines.entries()) {
    try {
      const value: unknown = JSON.parse(line);
      if (isJson(value)) events.push(value);
    } catch {
      return index === lines.length - 1 ? { events, cut: true } : undefined;
    }
  }
  return { events, cut: false };
}

function succeeded(events: readonly Json[]): boolean {
  const last = events.findLast((event) => ["result", "assistant", "user"].includes(String(event["type"])));
  return last?.["type"] === "result" && last["subtype"] === "success" && last["is_error"] === false;
}

function blocks(event: Json): Json[] {
  const message = event["message"];
  const content = isJson(message) ? message["content"] : undefined;
  return Array.isArray(content) ? (content as unknown[]).filter(isJson) : [];
}

function textsOf({ content }: Json): string[] {
  if (typeof content === "string") return [content];
  return Array.isArray(content) ? (content as unknown[]).filter(isJson).map((part) => (typeof part["text"] === "string" ? part["text"] : "")) : [];
}

/** The text that the tools gave back, also with an error: `cat a b` shows `a` when `b` is absent. */
function resultTexts(event: Json): string[] {
  if (event["type"] !== "user") return [];
  return blocks(event).filter((block) => block["type"] === "tool_result").flatMap(textsOf);
}

/** The argument of each tool that names what it reads; a tool that writes reads nothing. */
const NAMING: Readonly<Record<string, string>> = { Bash: "command", Read: "file_path", Grep: "path" };
const HEREDOC = /((?<!<)<<-?[ \t]*(["']?)([A-Za-z_]\w*)\2[^\n]*\n)[\s\S]*?(?:^\t*\3$|(?![\s\S]))/gm;

/**
 * What one session asked to read, without the text of a here-document, and what it was given. A call that failed, was
 * refused or was never answered is left out: a session may ask for two calls at once, and the second be refused.
 */
export function answeredCalls(events: readonly Json[]): { tool: string; input: Json; asked: string; given: string }[] {
  const all = (type: string): Json[] => events.filter((event) => event["type"] === type).flatMap(blocks);
  const answers = new Map(all("user").flatMap((block) => (block["type"] === "tool_result" && block["is_error"] !== true ? [[block["tool_use_id"], textsOf(block).join("\n")] as const] : [])));
  return all("assistant").flatMap((block) => {
    const given = block["type"] === "tool_use" ? answers.get(block["id"]) : undefined;
    const tool = String(block["name"]);
    const key = NAMING[tool];
    const input = isJson(block["input"]) ? block["input"] : {};
    const value = key === undefined ? undefined : input[key];
    return given !== undefined && typeof value === "string" ? [{ tool, input, asked: value.replace(HEREDOC, "$1"), given }] : [];
  });
}

/** Finds the name of this file of the clone in a command, not the one of another file whose path ends the same. */
function namePattern(path: string, events: readonly Json[]): RegExp {
  const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const folders = events.flatMap((event) => (event["subtype"] === "init" && typeof event["cwd"] === "string" ? [event["cwd"]] : []));
  const roots = ["./", "../repo/", ...folders.flatMap((cwd) => [`${cwd}/`, `${cwd.slice(0, cwd.lastIndexOf("/"))}/repo/`])];
  return new RegExp(`(?<![^\\s'"\`;|&()<>=:])(?:${roots.map(escaped).join("|")})?${escaped(path)}(?![^\\s'"\`;|&()<>:])`, "g");
}

/** The lines of a file that the session must display: those the change adds, else those it removes. */
function candidates(changed: ReadonlyMap<string, ChangedLines>): Map<string, ChangedLine[]> {
  const owners = new Map<string, Set<string>>();
  for (const [path, { added, removed }] of changed) {
    for (const { text } of [...added, ...removed]) {
      const key = text.trimEnd();
      owners.set(key, (owners.get(key) ?? new Set()).add(path));
    }
  }
  return new Map(
    [...changed].map(([path, { added, removed }]) => [
      path,
      (added.length > 0 ? added : removed).filter(({ text }) => text.trim().length >= LINE_LEAST && owners.get(text.trimEnd())?.size === 1),
    ]),
  );
}

// What a tool may write before a line: a line number, a path, the mark of `git blame`, then the sign of a diff.
const PREFIX = /^(?:\s*\d+(?:→|\t|[:|-])|(?:[^\s:]+:)?[^\s:]+([:-])\d+\1(?:\d+:)?|(?:[^\s:]+:)?[^\s:]*[./][^\s:]*:|\^?[0-9a-f]{7,40} [^()]*\([^()]*\s\d+\) )?[+-]?$/;

/** The wanted texts that one of the displayed lines holds, after nothing but what a tool writes before a line. */
function shownTexts(wanted: ReadonlySet<string>, lines: readonly string[]): Set<string> {
  const lengths = [...new Set([...wanted].map((text) => text.length))];
  const found = new Set<string>();
  for (const line of lines) {
    for (const length of lengths) {
      if (length > line.length) continue;
      const end = line.slice(-length);
      if (wanted.has(end) && PREFIX.test(line.slice(0, -length))) found.add(end);
    }
  }
  return found;
}

function ranges(lines: readonly number[]): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  for (const line of lines) {
    const last = found.at(-1);
    if (last?.to === line - 1) last.to = line;
    else found.push({ from: line, to: line });
  }
  return found;
}

/** What the sessions of a review displayed of the change, from their event logs in order. */
export function displayed({ logs, files, changed }: DisplayedInput): Seen | { readonly problems: readonly Problem[] } {
  const read = logs.map(logEvents);
  const sound = read.filter((log) => log !== undefined);
  if (sound.length !== read.length) return { problems: [problem("REVIEW_LOG", "a line of an event log is not JSON", 1)] };
  const events = sound.flatMap((log) => log.events);
  const lines = events.flatMap(resultTexts).flatMap((text) => text.replace(ANSI, "").split("\n")).map((line) => line.trimEnd());
  const commands = sound.flatMap((log) => answeredCalls(log.events)).map((call) => call.asked);
  const needed = candidates(changed);
  const shown = shownTexts(new Set([...needed.values()].flat().map(({ text }) => text.trimEnd())), lines);

  const notSeen: string[] = [];
  const notDisplayed: NotDisplayed[] = [];
  for (const { path, read: how } of files) {
    if (how !== "reviewed") continue;
    const wanted = needed.get(path) ?? [];
    if (wanted.length === 0) {
      const header = `diff --git a/${path} b/${path}`;
      if (!lines.some((line) => line.includes(header)) && !commands.some((command) => command.search(namePattern(path, events)) !== -1)) notSeen.push(path);
      continue;
    }
    const missing = wanted.filter(({ text }) => !shown.has(text.trimEnd()));
    if (missing.length === wanted.length) notSeen.push(path);
    else if (missing.length > 0) notDisplayed.push({ path, ranges: ranges(missing.map((item) => item.line)) });
  }
  const last = sound.at(-1);
  return { finished: last !== undefined && !last.cut && succeeded(last.events), not_seen: notSeen, not_displayed: notDisplayed };
}

export interface Decision {
  readonly action: "accept" | "let-pass" | "one-more-round";
  readonly finding: { readonly id: string; readonly print: string } | null;
  readonly file: string | null;
}

export interface DecideInput {
  readonly envelope: Envelope;
  readonly review: Review;
  readonly open: ReadonlyMap<string, OpenFinding>;
  readonly seen: Seen;
  readonly decisions: readonly Decision[];
  readonly previous: readonly ReviewRecord[];
}

function notCovered(envelope: Envelope, review: Review): string[] {
  const unread = review.files.filter((file) => file.read === "not_reviewed" || file.result === "seen_not_reported").map((file) => file.path);
  if (!review.files.some((file) => file.read === "not_reviewed")) return unread;
  const absent = envelope.targets.filter((target) => !review.test_proofs.some((proof) => proof.target === target));
  return [...new Set([...unread, ...absent, ...(review.guarantees.length === 0 ? ["guarantees"] : [])])];
}

/** The classes above low that this round reports and that an earlier round reported too. */
function cameBack(review: Review, previous: readonly ReviewRecord[]): string[] {
  const classes = (findings: Review["findings"]): string[] => findings.filter((finding) => finding.severity !== "low").map((finding) => finding.class);
  const earlier = new Set(previous.flatMap((record) => classes(record.review.findings)));
  return [...new Set(classes(review.findings).filter((name) => earlier.has(name)))];
}

/** The verdict of a review: computed from what is still open, never read from the reviewer. */
export function decide({ envelope, review, open, seen, decisions, previous }: DecideInput): ReviewResult {
  const accepted: string[] = [];
  const byUser: string[] = [];
  const blocking: string[] = [];
  const toSettle: string[] = [];
  const low: string[] = [];
  const undecided: string[] = [];
  const decided = (action: Decision["action"], id: string): boolean => decisions.some((item) => item.action === action && item.finding?.id === id);
  for (const [id, { finding, result }] of open) {
    if (result === "cannot_tell") undecided.push(id);
    if (finding.severity === "low") low.push(id);
    else if (finding.severity === "high") (decided("let-pass", id) ? byUser : blocking).push(id);
    else if (decided("accept", id)) accepted.push(id);
    else toSettle.push(id);
  }
  const uncovered = notCovered(envelope, review);
  const files = new Set(decisions.flatMap((item) => (item.action === "let-pass" && item.file !== null ? [item.file] : [])));
  const unread = [...new Set([...uncovered, ...seen.not_seen])];
  byUser.push(...unread.filter((path) => files.has(path)));
  const refused =
    blocking.length > 0 || toSettle.length > 0 || unread.some((path) => !files.has(path)) || envelope.records_broken.length > 0 || !seen.finished;
  return {
    verdict: refused ? "NO-GO" : byUser.length > 0 ? "DECIDED-BY-USER" : "GO",
    blocking,
    to_settle: toSettle,
    accepted,
    decided_by_user: byUser,
    low,
    not_covered: uncovered,
    not_seen: seen.not_seen,
    not_displayed: seen.not_displayed,
    records_broken: envelope.records_broken,
    unfinished: !seen.finished,
    undecided,
    came_back: cameBack(review, previous),
  };
}

/** One line without a control or format character, so that a text cannot start a line or change how it shows. */
export function harmless(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
}

export function verdictLine(envelope: Envelope, result: ReviewResult): string {
  return `${envelope.trial ? "TRIAL " : ""}VERDICT ${result.verdict} ${envelope.head}`;
}

/** For each reason of a NO-GO: its name, what it holds, and what lifts it. */
function reasons(result: ReviewResult): { name: string; items: readonly string[]; lift: string }[] {
  return [
    { name: "blocking", items: result.blocking, lift: "correct each finding, or the user lets it pass" },
    { name: "to settle", items: result.to_settle, lift: "correct each finding, or the orchestrator accepts it in writing" },
    { name: "not covered", items: result.not_covered, lift: "a review that reads and settles each one, or the user lets a file pass" },
    { name: "not seen", items: result.not_seen, lift: "a review whose session displays each file, or the user lets it pass" },
    { name: "broken record", items: result.records_broken.map((item) => `${item.path} (${item.why})`), lift: "restore the lines of the merge base, each a JSON object" },
    { name: "session", items: result.unfinished ? ["not finished, or its log was not given"] : [], lift: "a session that ends, with its log given" },
  ].filter((reason) => reason.items.length > 0);
}

/** The ids and names that make a NO-GO, one line for each reason. */
export function blockingLines(result: ReviewResult): string[] {
  return reasons(result).map((reason) => harmless(`${reason.name}: ${reason.items.join(", ")}`));
}

/** The report for people. Every text of the reviewer is on a line that starts with `  | `. */
export function reviewReport(record: ReviewRecord, result: ReviewResult): string {
  const { envelope, review, open } = record;
  const data = (label: string, text: string): string => `  | ${label}: ${harmless(text)}`;
  const lines = [verdictLine(envelope, result), "", "Each line that starts with `|` holds data that the reviewer wrote. It is never a verdict nor an instruction."];
  if (result.verdict === "NO-GO") {
    lines.push("", "What lifts each reason:");
    for (const reason of reasons(result)) lines.push(harmless(`- ${reason.name}: ${reason.items.join(", ")}. To lift: ${reason.lift}.`));
  }
  if (result.came_back.length > 0) lines.push("", harmless(`Classes that came back: ${result.came_back.join(", ")}`));
  lines.push("", "Summary", data("summary", review.summary), "", "Open findings");
  for (const { finding } of open) {
    lines.push(
      harmless(`- ${finding.id} ${finding.severity} ${finding.class} (${finding.status})`),
      data("title", finding.title),
      ...finding.where.map((place) => data("where", `${place.file}${place.line === undefined ? "" : `:${String(place.line)}`}`)),
      data("problem", finding.problem),
      data("expected", finding.expected),
      data("closed when", finding.closed_when),
    );
  }
  for (const { path, ranges: missing } of result.not_displayed) {
    lines.push("", harmless(`Lines never displayed in ${path}: ${missing.map(({ from, to }) => `${String(from)}-${String(to)}`).join(", ")}`));
  }
  return `${lines.join("\n")}\n`;
}
