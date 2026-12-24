import { stringify } from "yaml";
import { REQUIRED_ITEMS } from "../gate/required-items.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { hasStep, type StepRecord } from "./steps.ts";

export interface RequestCheckOutcome {
  readonly name: string;
  readonly ok: boolean;
}

export interface RequestCheckInput {
  readonly at: string;
  readonly level: string;
  readonly request: string;
  readonly head: string;
  readonly checks: readonly RequestCheckOutcome[];
  readonly attribution?: Attribution;
  /** The system the checks ran on: scripts/request-reuse.ts relies on a macOS run only. */
  readonly platform?: string;
}

export interface FailedTest {
  readonly file: string;
  readonly title: string;
}

export interface Attribution {
  readonly attributed: Readonly<Record<string, readonly FailedTest[]>>;
  readonly unattributed: readonly FailedTest[];
}

const STORY_NUMBER = /\/S-(\d+)$/;

function storyNumber(id: string): number {
  return Number(STORY_NUMBER.exec(id)?.[1] ?? 0);
}

/** Gives each failing test to the story whose AC ID starts its title; the others stay unattributed (REQ-022/S-3). Pure. */
export function attributeFailures(input: { request: string; stories: readonly string[]; failed: readonly FailedTest[] }): Attribution {
  const ordered = [...input.stories].sort((a, b) => storyNumber(a) - storyNumber(b));
  const owner = (title: string): string | undefined => ordered.find((story) => title.startsWith(`${story}/AC-`) && /^\d/.test(title.slice(story.length + 4)));
  const attributed: Record<string, FailedTest[]> = {};
  const unattributed: FailedTest[] = [];
  const owners = new Map(input.failed.map((test) => [test, owner(test.title)]));
  for (const story of ordered) {
    const own = input.failed.filter((test) => owners.get(test) === story);
    if (own.length > 0) attributed[story] = own;
  }
  for (const test of input.failed) if (owners.get(test) === undefined) unattributed.push(test);
  return { attributed, unattributed };
}

/** The titles of an attribution, as recorded. Pure. */
export function attributionTitles(attribution: Attribution): { attributed: Record<string, string[]>; unattributed: string[] } {
  return {
    attributed: Object.fromEntries(Object.entries(attribution.attributed).map(([story, tests]) => [story, tests.map((test) => test.title)])),
    unattributed: attribution.unattributed.map((test) => test.title),
  };
}

/** The `request_checked` step record: `pass` when every check passed (REQ-022/S-2). Pure. */
export function requestCheckRecord(input: RequestCheckInput): StepRecord {
  const { attribution } = input;
  const failed = attribution !== undefined && (attribution.unattributed.length > 0 || Object.keys(attribution.attributed).length > 0);
  return {
    at: input.at,
    level: input.level,
    target: input.request,
    step: "request_checked",
    head: input.head,
    ...(input.platform === undefined ? {} : { platform: input.platform }),
    result: input.checks.every((check) => check.ok) ? "pass" : "fail",
    checks: input.checks.map((check) => ({ name: check.name, ok: check.ok })),
    ...(failed ? attributionTitles(attribution) : {}),
  };
}

/** `REQUEST_NOT_LANDED` when some stories have no `landed` record; empty otherwise. Pure. */
export function notLandedProblems(request: string, stories: readonly string[], steps: readonly StepRecord[]): Problem[] {
  const missing = stories.map((id) => `${request}/${id}`).filter((target) => !hasStep(steps, target, "landed"));
  return missing.length === 0 ? [] : [problem("REQUEST_NOT_LANDED", `${request} has stories that have not landed: ${missing.join(", ")}`, 1)];
}

/** The last `limit` lines of a check output. Pure. */
export function lastLines(output: string, limit = 40): string {
  return output.trimEnd().split("\n").slice(-limit).join("\n");
}

export interface RequestCheckReport extends RequestCheckOutcome {
  readonly output: string;
}

/** The printed report: a line per check, the tail of each failure, the verdict. Pure. */
export function requestCheckLines(request: string, checks: readonly RequestCheckReport[], attribution?: Attribution): string[] {
  const lines = checks.map((check) => `${check.name}: ${check.ok ? "pass" : "fail"}`);
  if (attribution !== undefined) lines.push(...attributionLines(attribution));
  for (const check of checks.filter((item) => !item.ok)) lines.push(`--- ${check.name}`, lastLines(check.output));
  lines.push(`request check ${request}: ${checks.every((check) => check.ok) ? "passed" : "failed"}`);
  return lines;
}

/** One line per attributed story, then the unattributed count when there is one. Pure. */
export function attributionLines(attribution: Attribution): string[] {
  const lines = Object.entries(attribution.attributed).map(([story, tests]) => `${story}: ${String(tests.length)} failing tests`);
  if (attribution.unattributed.length > 0) lines.push(`unattributed: ${String(attribution.unattributed.length)} failing tests`);
  return lines;
}

const PROFILE_CHECK = /^(test check |rule |request check )/;
const TESTS_GREEN = new Set(["install", "unit tests", "integration tests"]);

function itemChecks(id: string, checks: readonly RequestCheckOutcome[]): readonly RequestCheckOutcome[] | undefined {
  if (id === "stories-landed") return undefined;
  if (id === "tests-green") return checks.filter((check) => TESTS_GREEN.has(check.name));
  if (id === "profile-checks-pass") return checks.filter((check) => PROFILE_CHECK.test(check.name));
  return checks.filter((check) => check.name === "coverage");
}

/** The `acceptance` checklist text the request check writes from its own outcomes, every covered item anchored to the request's stories. Pure. */
export function acceptanceChecklist(input: { request: string; checks: readonly RequestCheckOutcome[]; complete: boolean }): string {
  const anchor = `.factory/requests/${input.request}/request.md#stories`;
  const items = REQUIRED_ITEMS.acceptance.map((id) => {
    const group = itemChecks(id, input.checks);
    if (group === undefined) return { id, state: "covered", anchor };
    const failed = group.filter((check) => !check.ok);
    if (failed.length > 0) return { id, state: "missing", reason: failed.map((check) => `${check.name} fails`).join("; ") };
    if (group.length === 0 && !input.complete) return { id, state: "missing", reason: "not run: install fails" };
    return { id, state: "covered", anchor };
  });
  return stringify({ format: 1, stage: "acceptance", target: input.request, items });
}
