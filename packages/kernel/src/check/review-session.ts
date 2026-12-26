import { posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { sandboxSettings } from "../story/sandbox.ts";
import { logEvents } from "./review-verdict.ts";
import type { Claim, Finding, Recheck, Review, ReviewedFile, SessionState, TestProof } from "./review-shape.ts";

export interface ReviewSettings {
  readonly model: string;
  readonly effort: string;
  readonly minutes: number;
  readonly session_usd: number;
  readonly total_usd: number;
}

type Json = Readonly<Record<string, unknown>>;
type Refused = { readonly problems: readonly Problem[] };

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

const KINDS = ["code", "documents"] as const;
const AMOUNTS = ["minutes", "session_usd", "total_usd"] as const;
const SETTING_KEYS: readonly string[] = ["model", "effort", ...AMOUNTS];

const isName = (value: unknown): boolean => typeof value === "string" && value.trim() !== "";
const isAmount = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value) && value > 0;

function blockFaults(block: unknown, place: string): string[] {
  if (!isJson(block)) return [`${place} is missing or is not a map`];
  const faults = Object.keys(block).filter((key) => !SETTING_KEYS.includes(key)).map((key) => `${place} has the unknown key \`${key}\``);
  const { model, effort } = block;
  if (!isName(model)) faults.push(`${place}.model is missing`);
  else if (String(model).includes("@")) faults.push(`${place}.model is an alias: give the full name of the model`);
  if (!isName(effort)) faults.push(`${place}.effort is missing`);
  for (const key of AMOUNTS) if (!isAmount(block[key])) faults.push(`${place}.${key} must be a number above 0`);
  return faults;
}

/** The settings of one kind of review, from the section `review` of `.factory/project.yaml`; there is no default. */
export function reviewSettings(value: unknown, kind: (typeof KINDS)[number]): ReviewSettings | Refused {
  const section = isJson(value) ? value : {};
  const unknown = Object.keys(section).filter((key) => key !== "gate" && !(KINDS as readonly string[]).includes(key));
  const faults = [...unknown.map((key) => `review has the unknown key \`${key}\``), ...KINDS.flatMap((name) => blockFaults(section[name], `review.${name}`))];
  if (faults.length > 0) return { problems: faults.map((message) => problem("REVIEW_SETTINGS", message, 1)) };
  return section[kind] as ReviewSettings;
}

export interface SessionPaths {
  readonly repo: string;
  readonly input: string;
  readonly cwd: string;
  readonly tmp: string;
  readonly home: string;
  /** The clone with its dependencies, when there is one: read only. */
  readonly installed?: string | undefined;
}

/** Where the folders of the other sessions of the box lie. */
const SHARED_FOLDERS = ["/tmp", "/var/tmp"];
const CLOSED_TOOLS = ["Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent"];

export interface SessionCommand {
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

/** The arguments and the whole environment of the `claude` of one review session; nothing comes from the caller. */
export function sessionCommand(settings: Pick<ReviewSettings, "model" | "effort" | "session_usd">, paths: SessionPaths): SessionCommand {
  const { repo, input, cwd, tmp, home, installed } = paths;
  const given = installed === undefined ? [input] : [input, installed];
  const sandbox = sandboxSettings({ workdir: cwd, root: repo, hiddenPaths: [], readablePaths: [repo, ...given, tmp], protectedPaths: given, platform: "linux", uid: undefined });
  const policy = sandbox["filesystem"] as Json & { readonly denyRead: readonly string[] };
  const filesystem = { ...policy, denyRead: [...policy.denyRead, ...SHARED_FOLDERS], allowWrite: [cwd, tmp] };
  const readable = [repo, ...given, cwd, tmp].map((path) => `Read(/${posix.join(path, "**")})`);
  const user = posix.basename(home);
  return {
    args: [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "--safe-mode",
      "--restricted",
      "--no-chrome",
      "--no-session-persistence",
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
      "--add-dir",
      repo,
      ...given,
      "--settings",
      JSON.stringify({ sandbox: { ...sandbox, filesystem }, permissions: { defaultMode: "dontAsk", allow: ["Bash", ...readable], deny: CLOSED_TOOLS } }),
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--tools=Bash,Read,Grep,Glob",
      "--model",
      settings.model,
      "--effort",
      settings.effort,
      "--max-budget-usd",
      String(settings.session_usd),
    ],
    env: {
      HOME: home,
      USER: user,
      LOGNAME: user,
      PATH: `${posix.join(input, "bin")}:/usr/local/bin:/usr/bin:/bin`,
      LANG: "C.UTF-8",
      TERM: "dumb",
      TMPDIR: tmp,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_OPTIONAL_LOCKS: "0",
      DISABLE_AUTOUPDATER: "1",
      ENABLE_CLAUDEAI_MCP_SERVERS: "false",
      CLAUDE_CODE_TMPDIR: tmp,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
      CLAUDE_CODE_DISABLE_ARTIFACT: "1",
    },
  };
}

export interface SessionInput {
  readonly log: string;
  readonly exit: number | null;
  readonly model: string;
  readonly clone_changed: boolean;
  /** Of the files given to this session. */
  readonly not_reviewed: number;
}

export interface SessionEnd {
  readonly state: SessionState;
  readonly model: string | null;
  readonly cost_usd: number | null;
  readonly why: string | null;
}

const TOOLS: readonly string[] = ["Bash", "Glob", "Grep", "Read"];
const CUT_EXITS: readonly (number | null)[] = [124, 137, null];
const REFUSALS: ReadonlySet<unknown> = new Set(["model_refusal_no_fallback", "model_refusal_fallback"]);
const ENGINE_MESSAGE = "<synthetic>";

const messageOf = (event: Json): Json => (isJson(event["message"]) ? event["message"] : {});

function answeringModels(events: readonly Json[]): string[] {
  const named = events.flatMap((event): unknown[] => {
    if (event["type"] === "assistant") return [messageOf(event)["model"]];
    return event["type"] === "result" && isJson(event["modelUsage"]) ? Object.keys(event["modelUsage"]) : [];
  });
  return named.filter((name): name is string => typeof name === "string" && name !== ENGINE_MESSAGE);
}

const emptyList = (value: unknown): boolean => Array.isArray(value) && value.length === 0;

function startFault(events: readonly Json[]): string | undefined {
  const starts = events.filter((event) => event["type"] === "system" && event["subtype"] === "init");
  if (starts.length === 0) return "there is no start event";
  const asAsked = starts.every(({ tools, mcp_servers: servers, skills, permissionMode }) => {
    const sameTools = Array.isArray(tools) && isDeepStrictEqual([...(tools as unknown[])].sort(), TOOLS);
    return sameTools && emptyList(servers) && emptyList(skills) && permissionMode === "dontAsk";
  });
  return asAsked ? undefined : "the start has another tool, server, skill or permission mode than asked";
}

const refused = (event: Json): boolean =>
  (event["type"] === "system" && REFUSALS.has(event["subtype"])) ||
  (event["type"] === "assistant" && messageOf(event)["stop_reason"] === "refusal") ||
  (event["type"] === "result" && event["stop_reason"] === "refusal");

/** How a session ended: the first state that fits. */
export function sessionState({ log, exit, model: asked, clone_changed: changed, not_reviewed: unread }: SessionInput): SessionEnd {
  const read = logEvents(log);
  const events = read?.events ?? [];
  const result = events.findLast((event) => event["type"] === "result");
  const models = answeringModels(events);
  const other = models.find((name) => name !== asked);
  const cost = result?.["total_cost_usd"];
  const end = (state: SessionState, why: string | null = null): SessionEnd => ({
    state,
    model: other ?? models[0] ?? null,
    cost_usd: typeof cost === "number" ? cost : null,
    why,
  });
  if (read === undefined) return end("failed", "the log cannot be read");
  const fault = startFault(events) ?? (changed ? "the clone changed during the session" : undefined);
  if (fault !== undefined) return end("failed", fault);
  if (events.some(refused)) return end("declined");
  if (other !== undefined) return end("failed", "REVIEW_MODEL");
  const last = events.at(-1);
  if (last?.["type"] === "result" && last["subtype"] === "error_max_budget_usd") return end("ceiling");
  if (result === undefined) return CUT_EXITS.includes(exit) ? end("unfinished") : end("failed", `the session ended without a result, with exit code ${String(exit)}`);
  if (result["subtype"] === "success" && result["is_error"] === false) return end(unread > 0 ? "unfinished" : "finished");
  return end("failed", `the session ended with the error \`${String(result["subtype"])}\``);
}

export interface Left {
  readonly files: readonly string[];
  readonly rest: readonly string[];
}

export interface LeftInput {
  /** What the first session of the run was given. */
  readonly first: Left;
  /** The joined file of the attempts that gave one. */
  readonly joined: Review | null;
  /** The state of the last attempt. */
  readonly state: SessionState;
  /** The kept list of guarantees. */
  readonly kept: readonly string[];
}

export function leftAfter({ first, joined, state, kept }: LeftInput): Left {
  const reviewed = new Set((joined?.files ?? []).filter((file) => file.read === "reviewed").map((file) => file.path));
  const held = new Set((joined?.guarantees ?? []).map((item) => item.guarantee));
  const answered = new Set([...(joined?.test_proofs ?? []).map((proof) => proof.target), ...(joined?.rechecks ?? []).map((recheck) => recheck.id)]);
  const isLeft = (item: string): boolean => {
    if (item === "end") return state !== "finished";
    if (item === "guarantees") return held.size === 0 || kept.some((guarantee) => !held.has(guarantee));
    return !answered.has(item);
  };
  return { files: first.files.filter((path) => !reviewed.has(path)), rest: first.rest.filter(isLeft) };
}

export interface Attempt {
  readonly attempt: number;
  readonly state: SessionState;
  /** The model asked. */
  readonly model: string;
  readonly cost_usd: number | null;
  /** Whether the attempt gave its file. */
  readonly gave: boolean;
  readonly left: Left;
}

export interface Limits {
  readonly minutes: number;
  readonly session_usd: number;
  readonly total_usd: number;
  /** The model of the other kind of review; null when it is the same. */
  readonly other_model: string | null;
}

export type Next = { readonly start: { readonly model: string; readonly left: Left } } | { readonly done: true } | { readonly stop: string };

const CONTINUED: ReadonlySet<SessionState> = new Set(["finished", "unfinished", "ceiling"]);
const CONTINUATIONS = 2;

/** The model of the next session, or why there is none, before the cost is looked at. */
function following(attempts: readonly Attempt[], last: Attempt, { other_model: other }: Limits, trial: boolean): { readonly model: string } | { readonly stop: string } {
  const earlier = attempts.slice(0, -1);
  if (last.state === "finished" && !last.gave) return { stop: "the session finished, and its file has a problem or answers nothing" };
  if (CONTINUED.has(last.state)) {
    const used = earlier.filter((attempt) => CONTINUED.has(attempt.state)).length;
    return used < CONTINUATIONS ? { model: last.model } : { stop: "two more sessions were started already, and something is still left" };
  }
  if (last.state === "failed") return { stop: "the session failed" };
  if (earlier.some((attempt) => attempt.state === "declined")) return { stop: "the model declined a second time: a person takes over" };
  if (trial) return { stop: "the model declined in a trial: a person takes over" };
  if (other === null || other === last.model) return { stop: "the model declined and there is no other model: a person takes over" };
  return { model: other };
}

/** Amounts are compared without the rounding error of their sum. */
const billionths = (usd: number): number => Math.round(usd * 1e9);

/** What follows the last attempt of this run. */
export function nextAttempt(attempts: readonly Attempt[], limits: Limits, trial: boolean): Next {
  const last = attempts.at(-1);
  if (last === undefined) return { stop: "there is no attempt" };
  if (last.gave && last.left.files.length === 0 && last.left.rest.length === 0) return { done: true };
  const next = following(attempts, last, limits, trial);
  if ("stop" in next) return next;
  const spent = attempts.reduce((sum, attempt) => sum + (attempt.cost_usd ?? limits.session_usd), 0);
  if (billionths(spent + limits.session_usd) > billionths(limits.total_usd)) return { stop: `one more session could pass the total of ${String(limits.total_usd)} USD` };
  return { start: { model: next.model, left: last.left } };
}

const SUMMARY_LIMIT = 4000;
const FINDING_NAME = /R\d+-\d+/g;
const LIFTING: ReadonlySet<Recheck["result"]> = new Set(["closed", "withdrawn"]);

const unique = <T>(items: readonly T[]): T[] => items.filter((item, index) => items.findIndex((other) => isDeepStrictEqual(other, item)) === index);

/** The second file with its findings numbered after those of the first. */
function renumbered(second: Review, after: number): Review {
  const names = new Map(second.findings.map(({ id }, index) => [id, id.replace(/\d+$/, String(after + index + 1))]));
  const name = (id: string): string => names.get(id) ?? id;
  const inText = (text: string): string => text.replace(FINDING_NAME, name);
  return {
    ...second,
    findings: second.findings.map((finding) => ({ ...finding, id: name(finding.id) })),
    test_proofs: second.test_proofs.map((proof): TestProof => ({
      ...proof,
      wrong_build: inText(proof.wrong_build),
      caught_by: "finding" in proof.caught_by ? { finding: name(proof.caught_by.finding) } : proof.caught_by,
    })),
    claims: second.claims.map((claim): Claim => ({
      ...claim,
      claim: inText(claim.claim),
      ...(claim.finding === undefined ? {} : { finding: name(claim.finding) }),
    })),
    files: second.files.map((file) => ({
      ...file,
      ...(file.why === undefined ? {} : { why: inText(file.why) }),
      ...(file.seen === undefined ? {} : { seen: inText(file.seen) }),
      ...(file.earlier_note === undefined ? {} : { earlier_note: inText(file.earlier_note) }),
    })),
  };
}

/** For a finding with two rechecks, the one that leaves it open. */
function joinedRechecks(rechecks: readonly Recheck[]): Recheck[] {
  const byId = new Map<string, Recheck>();
  for (const recheck of rechecks) {
    const held = byId.get(recheck.id);
    if (held === undefined || (LIFTING.has(held.result) && !LIFTING.has(recheck.result))) byId.set(recheck.id, recheck);
  }
  return [...byId.values()];
}

function joinedFile(entries: readonly [ReviewedFile, ...ReviewedFile[]], named: ReadonlySet<string>): ReviewedFile {
  const read = entries.filter((entry) => entry.read === "reviewed");
  const [one] = read;
  if (one === undefined) return entries[0];
  const note = read.find((entry) => entry.earlier_note !== undefined)?.earlier_note;
  const noted = note === undefined ? {} : { earlier_note: note };
  const seen = read.find((entry) => entry.result === "seen_not_reported");
  if (seen !== undefined) return { ...seen, ...noted };
  return { path: one.path, read: "reviewed", result: named.has(one.path) ? "reported" : "no_defect", ...noted };
}

function joinedFiles(files: readonly ReviewedFile[], findings: readonly Finding[]): ReviewedFile[] {
  const named = new Set(findings.flatMap((finding) => finding.where.map((place) => place.file)));
  const byPath = new Map<string, [ReviewedFile, ...ReviewedFile[]]>();
  for (const file of files) {
    const held = byPath.get(file.path);
    if (held === undefined) byPath.set(file.path, [file]);
    else held.push(file);
  }
  return [...byPath.values()].map((entries) => joinedFile(entries, named));
}

/** One file from two sessions of one round; `carried` are the findings still open in the last record. */
export function joinReviews(first: Review, second: Review, carried: readonly Finding[]): Review {
  const added = renumbered(second, first.findings.length);
  const findings = [...first.findings, ...added.findings];
  const rechecks = joinedRechecks([...(first.rechecks ?? []), ...(added.rechecks ?? [])]);
  const lifted = new Set(rechecks.filter((recheck) => LIFTING.has(recheck.result)).map((recheck) => recheck.id));
  const targets = new Set(first.test_proofs.map((proof) => proof.target));
  const summary = [first.summary, added.summary].filter((text) => text !== "").join("\n\n");
  return {
    format: 1,
    summary: Array.from(summary).slice(0, SUMMARY_LIMIT).join(""),
    guarantees: unique([...first.guarantees, ...added.guarantees]),
    files: joinedFiles([...first.files, ...added.files], [...findings, ...carried.filter((finding) => !lifted.has(finding.id))]),
    findings,
    test_proofs: [...first.test_proofs, ...added.test_proofs.filter((proof) => !targets.has(proof.target))],
    claims: unique([...first.claims, ...added.claims]),
    not_verified: unique([...first.not_verified, ...added.not_verified]),
    ...(first.rechecks === undefined && added.rechecks === undefined ? {} : { rechecks }),
    ...(first.missed_low === undefined && added.missed_low === undefined ? {} : { missed_low: unique([...(first.missed_low ?? []), ...(added.missed_low ?? [])]) }),
  };
}
