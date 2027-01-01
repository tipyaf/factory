import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { LINE_BREAK } from "./prompts.ts";
import type { StepRecord } from "./steps.ts";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  readonly title: string;
  /** Why it is wrong and what is expected; absent from the reviews written before this field existed. */
  readonly detail?: string;
  readonly severity: Severity;
  readonly criterion?: string;
  readonly rule?: string;
  readonly proof: { readonly command: string; readonly output: string };
}

export interface ReviewRead {
  readonly findings?: readonly Finding[];
  readonly problems: readonly Problem[];
}

const CODE = "REVIEW_INVALID";
const MAX_FINDINGS = 8;
// Longer than every title recorded before 2027 (826 at most): a refusal throws a paid review away.
const TITLE_LIMIT = 1000;
const DETAIL_LIMIT = 2000;
// Every control character but the tab and the line breaks of a text of several lines.
const CONTROL = /(?![\t\n\r])\p{Cc}/u;
const SEVERITIES: readonly Severity[] = ["high", "medium", "low"];
const FULL_AC_ID = /^REQ-\d+\/S-\d+\/AC-\d+$/;
const RULE_ID = /^[A-Z]+-\d+$/;
const KEYS = ["title", "detail", "severity", "criterion", "rule", "proof"];

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isMap(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkFinding(raw: unknown, position: number): { finding?: Finding; problems: Problem[] } {
  const where = `finding ${String(position)}`;
  const bad = (message: string): Problem => problem(CODE, `${where}: ${message}`, 1);
  if (!isMap(raw)) return { problems: [bad("must be a mapping")] };
  const problems: Problem[] = [];
  if (!isText(raw["title"])) problems.push(bad("`title` must be a non-empty text"));
  if (isText(raw["title"])) {
    const { title } = raw;
    if (LINE_BREAK.test(title)) problems.push(bad("`title` must be one line; put the rest in `detail`"));
    if (title.length > TITLE_LIMIT) problems.push(bad(`\`title\` has ${String(title.length)} characters; at most ${String(TITLE_LIMIT)} are allowed, put the rest in \`detail\``));
  }
  const detail = raw["detail"];
  const hasDetail = Object.hasOwn(raw, "detail");
  if (hasDetail && !isText(detail)) problems.push(bad("`detail` must be a non-empty text"));
  if (isText(detail)) {
    if (CONTROL.test(detail)) problems.push(bad("`detail` must hold no control character but line breaks and tabs"));
    if (detail.length > DETAIL_LIMIT) problems.push(bad(`\`detail\` has ${String(detail.length)} characters; at most ${String(DETAIL_LIMIT)} are allowed`));
  }
  const severity = SEVERITIES.find((item) => item === raw["severity"]);
  if (severity === undefined) problems.push(bad("`severity` must be `high`, `medium` or `low`"));
  const hasCriterion = Object.hasOwn(raw, "criterion");
  const hasRule = Object.hasOwn(raw, "rule");
  if (!hasCriterion && !hasRule) problems.push(bad("needs at least one of `criterion` and `rule`"));
  const criterion = raw["criterion"];
  if (hasCriterion && !(typeof criterion === "string" && FULL_AC_ID.test(criterion))) {
    problems.push(bad("`criterion` must be a full AC ID (REQ-<n>/S-<n>/AC-<n>)"));
  }
  const rule = raw["rule"];
  if (hasRule && !(typeof rule === "string" && RULE_ID.test(rule))) {
    problems.push(bad("`rule` must be a rule ID such as CODE-002"));
  }
  const proof = raw["proof"];
  if (!isMap(proof)) {
    problems.push(bad("`proof` must be a mapping with `command` and `output`"));
  } else {
    if (!isText(proof["command"])) problems.push(bad("`proof.command` must be a non-empty text"));
    if (typeof proof["output"] !== "string") problems.push(bad("`proof.output` must be a text"));
    for (const key of Object.keys(proof)) {
      if (key !== "command" && key !== "output") problems.push(bad(`unknown key \`proof.${key}\``));
    }
  }
  for (const key of Object.keys(raw)) {
    if (!KEYS.includes(key)) problems.push(bad(`unknown key \`${key}\``));
  }
  if (problems.length > 0 || !isText(raw["title"]) || severity === undefined || !isMap(proof)) return { problems };
  return {
    finding: {
      title: raw["title"],
      ...(hasDetail ? { detail: detail as string } : {}),
      severity,
      ...(hasCriterion ? { criterion: criterion as string } : {}),
      ...(hasRule ? { rule: rule as string } : {}),
      proof: { command: proof["command"] as string, output: proof["output"] as string },
    },
    problems,
  };
}

/** Reads the text of `.fx/review.yaml`: the findings, most severe first, or the problems. Pure. */
export function readReview(text: string): ReviewRead {
  let data: unknown;
  try {
    data = parse(text);
  } catch {
    data = undefined;
  }
  if (!isMap(data)) return { problems: [problem(CODE, "the file is not a YAML mapping", 1)] };
  const problems: Problem[] = [];
  if (data["format"] !== 1) problems.push(problem(CODE, "`format` must be 1", 1));
  for (const key of Object.keys(data)) {
    if (key !== "format" && key !== "findings") problems.push(problem(CODE, `unknown key \`${key}\``, 1));
  }
  const list = data["findings"];
  if (!Array.isArray(list)) {
    problems.push(problem(CODE, "`findings` must be a list", 1));
    return { problems };
  }
  if (list.length > MAX_FINDINGS) {
    problems.push(problem(CODE, `${String(list.length)} findings; at most ${String(MAX_FINDINGS)} are allowed`, 1));
    return { problems };
  }
  const findings: Finding[] = [];
  list.forEach((raw: unknown, index) => {
    const checked = checkFinding(raw, index + 1);
    problems.push(...checked.problems);
    if (checked.finding !== undefined) findings.push(checked.finding);
  });
  if (problems.length > 0) return { problems };
  const sorted = SEVERITIES.flatMap((severity) => findings.filter((item) => item.severity === severity));
  return { findings: sorted, problems };
}

export type FindingClass = "fix" | "unproven" | "advisory";

export interface Replay {
  readonly exitCode: number;
  readonly timedOut: boolean;
  /** The last 2000 characters the proof wrote to its standard output and standard error. */
  readonly output?: string;
}

const BEFORE_PATH = /[A-Za-z0-9._\-/]/;
const AFTER_PATH = /[/'"\s;)]/;

/** The paths of the story worktree and of the replay worktree, in the same order. */
export interface ReplayPaths {
  readonly story: readonly string[];
  readonly replay: readonly string[];
}

/** Changes each whole-path occurrence of the story worktree's paths in a proof command to the replay worktree's; the longer path first. Pure. */
export function proofInReplay(command: string, paths: ReplayPaths): string {
  const pairs = paths.story
    .map((from, index) => ({ from, to: paths.replay[index] ?? from }))
    .filter((pair) => pair.from !== "")
    .sort((a, b) => b.from.length - a.from.length);
  let result = "";
  let at = 0;
  while (at < command.length) {
    const before = at === 0 ? undefined : command[at - 1];
    const hit =
      before !== undefined && BEFORE_PATH.test(before)
        ? undefined
        : pairs.find((pair) => {
            if (!command.startsWith(pair.from, at)) return false;
            const after = command[at + pair.from.length];
            return after === undefined || AFTER_PATH.test(after);
          });
    if (hit === undefined) {
      result += command.charAt(at);
      at += 1;
    } else {
      result += hit.to;
      at += hit.from.length;
    }
  }
  return result;
}

export type ClassifiedFinding = Finding & { readonly class: FindingClass };

/** The stack profile's `mutation` setting. */
export interface MutationSetting {
  readonly tool: string;
  readonly command: string;
}

/** Reads the `mutation` value of a stack profile; undefined unless it has a `tool` and a `command`. Pure. */
export function readMutationSetting(value: unknown): MutationSetting | undefined {
  if (!isMap(value)) return undefined;
  const { tool, command } = value;
  return isText(tool) && isText(command) ? { tool, command } : undefined;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when the proof command runs the mutation command, or names the mutation tool as a whole word. Pure. */
export function isMutationProof(command: string, mutation: MutationSetting | undefined): boolean {
  if (mutation === undefined) return false;
  return command.includes(mutation.command) || new RegExp(`\\b${escapeRegExp(mutation.tool)}\\b`).test(command);
}

/**
 * Classes each finding by its replayed proof: only a failing proof on one of the story's criteria is a fix. A proof that
 * runs mutation testing is advisory whatever its replay: the request's mutation pass finds those. Pure.
 */
export function classifyFindings(
  findings: readonly Finding[],
  replays: readonly Replay[],
  criteria: readonly string[],
  mutation?: MutationSetting,
): readonly ClassifiedFinding[] {
  return findings.map((item, index) => {
    if (isMutationProof(item.proof.command, mutation)) return { ...item, class: "advisory" };
    const replay = replays[index];
    if (replay === undefined || replay.timedOut || replay.exitCode === 0) return { ...item, class: "unproven" };
    const mine = item.criterion !== undefined && criteria.includes(item.criterion);
    return { ...item, class: mine ? "fix" : "advisory" };
  });
}

/** The target's records from its latest `started` record on (that record included); all of them when it has none. Pure. */
export function attemptSteps(steps: readonly StepRecord[], target: string): readonly StepRecord[] {
  const mine = steps.filter((record) => record.target === target);
  const started = mine.findLastIndex((record) => record.step === "started");
  return started === -1 ? mine : mine.slice(started);
}

/** The current attempt's latest `review` record, unless a `review_superseded` record of the target follows it. Pure. */
export function currentReview(steps: readonly StepRecord[], target: string): StepRecord | undefined {
  const mine = attemptSteps(steps, target);
  const review = mine.findLast((record) => record.step === "review");
  if (review === undefined) return undefined;
  return mine.slice(mine.lastIndexOf(review) + 1).some((record) => record.step === "review_superseded") ? undefined : review;
}

/** True when the target has a current review and either none of its findings is `fix` or a `review_fixed` record follows it. Pure. */
export function reviewClosed(steps: readonly StepRecord[], target: string): boolean {
  const mine = attemptSteps(steps, target);
  const review = currentReview(steps, target);
  if (review === undefined) return false;
  if (!(review.findings ?? []).some((item) => item.class === "fix")) return true;
  return mine.slice(mine.lastIndexOf(review) + 1).some((record) => record.step === "review_fixed");
}

/**
 * The text of the macOS list file without the entries `present` refuses; comments, blank lines and the order stay. An entry
 * is a line that is not blank and does not start with `#`, as `parseMacosList` reads it.
 */
export function replayMacosList(text: string, present: (path: string) => boolean): string {
  const lines = text.split("\n");
  const kept = lines.filter((line) => {
    const entry = line.trim();
    return entry === "" || entry.startsWith("#") || present(entry);
  });
  return kept.length === lines.length ? text : kept.join("\n");
}
