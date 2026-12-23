import type { AddedDependency } from "../check/added-dependencies.ts";
import type { RunRecord } from "../measure/record.ts";
import type { GateRecord } from "../state/records.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StepRecord } from "./steps.ts";

export interface PrStory {
  readonly target: string;
  readonly title: string;
  /** Short hash of the story's `land(<target>)` commit on the integration branch. */
  readonly commit: string;
}

export interface PrBodyInput {
  readonly request: string;
  readonly title: string;
  readonly stories: readonly PrStory[];
  readonly runs: readonly RunRecord[];
  readonly checks: readonly { readonly name: string; readonly ok: boolean }[];
  /** The request's step records: the `review_red` ones list what fix rounds changed in the tests. */
  readonly steps?: readonly StepRecord[];
  /** The packages the branch adds to the lockfile. */
  readonly dependencies?: readonly AddedDependency[];
}

interface Tally {
  runs: number;
  usd: number;
}

function storyNumber(target: string): number {
  return Number(/\/S-(\d+)$/.exec(target)?.[1] ?? 0);
}

function cost(run: RunRecord): number {
  return run.cost_computed ?? run.cost_reported ?? 0;
}

function row(name: string, tally: Tally): string {
  return `| ${name} | ${String(tally.runs)} | ${tally.usd.toFixed(2)} |`;
}

const PLAIN_VERSION = /^\d+\.\d+\.\d+[0-9A-Za-z.+-]*$/;

/** A code span, where GitHub reads no Markdown, mention or issue keyword; no real name or version has whitespace. */
function code(text: string): string {
  return `\`${text.replaceAll("`", "").replace(/\s/g, "%20")}\``;
}

function dependencyLine({ name, version, isNew }: AddedDependency): string {
  return `- ${code(name)} ${PLAIN_VERSION.test(version) ? version : code(version)} (${isNew ? "new" : "new version"})`;
}

/** The body of a request's pull request, from its records. Pure. */
export function prBody(input: PrBodyInput): string {
  const steps = new Map<string, Tally>();
  const verify: Tally = { runs: 0, usd: 0 };
  const total: Tally = { runs: 0, usd: 0 };
  for (const run of input.runs) {
    const tally = run.step === "verify" ? verify : (steps.get(run.step) ?? steps.set(run.step, { runs: 0, usd: 0 }).get(run.step) ?? verify);
    tally.runs += 1;
    tally.usd += cost(run);
    total.runs += 1;
    total.usd += cost(run);
  }
  const reviewed = (input.steps ?? []).filter((record) => record.step === "review_red");
  const tests = reviewed.flatMap((record) => (record.changedTests ?? []).map((item) => `- ${record.target}: ${item.file} "${item.title}"`));
  const support = reviewed.flatMap((record) => (record.supportChanged ?? []).map((file) => `- ${record.target}: ${file}`));
  const added = (input.dependencies ?? []).map(dependencyLine);
  const stories = [...input.stories].sort((a, b) => storyNumber(a.target) - storyNumber(b.target));
  return [
    `## ${input.request} ${input.title}`,
    "",
    "### Stories",
    "",
    "| Story | Title | Landed |",
    "| --- | --- | --- |",
    ...stories.map((story) => `| ${story.target} | ${story.title} | ${story.commit} |`),
    "",
    "### Cost",
    "",
    "| Step | Runs | USD |",
    "| --- | --- | --- |",
    ...[...steps].map(([name, tally]) => row(name, tally)),
    ...(verify.runs > 0 ? [row("specs gate (verify)", verify)] : []),
    row("total", total),
    "",
    ...(tests.length > 0 ? ["### Existing tests changed by fix rounds", "", ...tests, ""] : []),
    ...(support.length > 0 ? ["### Test support changed in fix rounds", "", ...support, ""] : []),
    ...(added.length > 0 ? ["### Dependencies added to the lockfile", "", ...added, ""] : []),
    "### Checks",
    "",
    ...input.checks.map((check) => `- ${check.name}: ${check.ok ? "pass" : "fail"}`),
    "",
  ].join("\n");
}

export type PrDecision =
  | { readonly kind: "open"; readonly checks: readonly { readonly name: string; readonly ok: boolean }[] }
  | { readonly kind: "already"; readonly url: string }
  | { readonly kind: "refused"; readonly problem: Problem };

/** Whether `fx request pr` may open the PR at `head`, from the request's step records; `same` tells which recorded heads count as `head`. Pure. */
export function prDecision(request: string, head: string, steps: readonly StepRecord[], acceptance: GateRecord | null, same: (recorded: string) => boolean = (recorded) => recorded === head): PrDecision {
  const own = steps.filter((record) => record.target === request);
  const checked = own.filter((record) => record.step === "request_checked").at(-1);
  if (checked?.result !== "pass" || checked.head === undefined || !same(checked.head)) {
    return { kind: "refused", problem: problem("REQUEST_NOT_CHECKED", `${request} has no passing request check at the tip ${head.slice(0, 7)} of its integration branch; run fx request check ${request}`, 1) };
  }
  const opened = own.filter((record) => record.step === "pr_opened").at(-1);
  if (opened?.url !== undefined) {
    if (opened.head !== undefined && same(opened.head)) return { kind: "already", url: opened.url };
    return { kind: "refused", problem: problem("PR_EXISTS", `${request} already has the open PR ${opened.url} at another head; push the new commits to it`, 1) };
  }
  if (acceptance === null) {
    return { kind: "refused", problem: problem("REQUEST_NOT_ACCEPTED", `${request} has no valid passing acceptance gate; run fx request check ${request}, which records it`, 1) };
  }
  return { kind: "open", checks: checked.checks ?? [] };
}
