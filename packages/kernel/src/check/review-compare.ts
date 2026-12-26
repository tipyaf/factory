import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { ReviewOutcome } from "../loop/review-run.ts";
import { findingPrint } from "./review-journal.ts";
import type { Comparison, Defect, DefectPlace, SetCase } from "./review-set.ts";
import type { Finding, ReviewRecord } from "./review-shape.ts";
import type { Fact } from "./review-run.ts";

export interface Trial {
  readonly format: 1;
  readonly run: number;
  readonly version: number;
  readonly case: string;
  readonly try: number;
  readonly outcome: ReviewOutcome;
}

export interface Label {
  readonly case: string;
  readonly print: string;
  readonly label: { readonly defect: string } | "new" | "false";
  readonly reason: string;
}

export interface Labels {
  readonly format: 1;
  readonly by: string;
  readonly at: string;
  readonly labels: readonly Label[];
}

export interface Spread {
  readonly low: number;
  readonly high: number;
}

export interface Tally {
  readonly total: Spread;
  readonly by_class: Readonly<Record<string, Spread>>;
  readonly by_severity: Readonly<Record<"high" | "medium" | "low", Spread>>;
  readonly by_first_seen: Readonly<Record<"first_review" | "later", Spread>> | null;
}

export interface Counts {
  readonly found: Tally;
  readonly missed: Tally;
  readonly false: Tally;
  readonly new: Tally;
  readonly share_found: Spread | null;
  readonly false_a_case: Spread | null;
  readonly missed_displayed: Spread;
  readonly verdicts: Readonly<Record<"right" | "wrong" | "none", Spread>>;
  readonly cost_usd: number;
}

export interface VersionCounts {
  readonly version: number;
  readonly real: Counts;
  readonly planted: Counts;
}

type Refused = { readonly problems: readonly Problem[] };

const refused = (code: string, message: string): Refused => ({ problems: [problem(code, message, 1)] });

const keyOf = (run: number, version: number, name: string): string => `${String(run)}-${String(version)}-${name}`;

/** The try that counts of each trial. */
export function lastTries(runs: readonly Trial[]): ReadonlyMap<string, Trial> {
  const last = new Map<string, Trial>();
  for (const trial of runs) {
    const key = keyOf(trial.run, trial.version, trial.case);
    if (trial.try > (last.get(key)?.try ?? 0)) last.set(key, trial);
  }
  return last;
}

export interface Planned {
  readonly run: number;
  readonly version: number;
  readonly case: string;
  /** The last try, when there is one. */
  readonly last: Trial | undefined;
  readonly done: boolean;
}

/** Every trial of a comparison, in the order that lets a stop leave versions with the same cases. */
export function plannedTrials(comparison: Comparison, runs: readonly Trial[]): readonly Planned[] {
  const last = lastTries(runs);
  return Array.from({ length: comparison.runs }, (_, index) => index + 1).flatMap((run) =>
    comparison.cases.flatMap((name) =>
      comparison.versions.map((_, version): Planned => {
        const trial = last.get(keyOf(run, version, name));
        return { run, version, case: name, last: trial, done: trial !== undefined && trial.outcome.stopped_by !== "runner" };
      }),
    ),
  );
}

export const moneySpent = (runs: readonly Trial[]): number => runs.reduce((sum, trial) => sum + trial.outcome.cost_usd, 0);

/** The number of the next try; a stop may have left the logs of a try without its outcome. */
export function nextTry(names: readonly string[], trial: string): number {
  const numbers = names.flatMap((name) => {
    const found = name.startsWith(`${trial}-`) ? /^(\d+)(?:-log-\d+\.jsonl|\.json)$/.exec(name.slice(trial.length + 1)) : null;
    return found === null ? [] : [Number(found[1])];
  });
  return Math.max(0, ...numbers) + 1;
}

/** Amounts are compared without the rounding error of their sum. */
const billionths = (usd: number): number => Math.round(usd * 1e9);

/** Whether the next trial could pass the amount; a trial of two passes can cost twice the total. */
export function overAmount(spent: number, total: number, mode: string, most: number): boolean {
  return billionths(spent + total * (mode === "one" ? 1 : 2)) > billionths(most);
}

const linesHold = (place: DefectPlace, file: string, line: number): boolean => place.file === file && place.from <= line && line <= place.to;

/** The defects of a case with a place that the finding names. */
function proposals(finding: Finding, defects: readonly Defect[]): string[] {
  const near = defects.filter((defect) =>
    finding.where.some((named) => defect.where.some((place) => (named.whole === true ? place.file === named.file : linesHold(place, named.file, named.line ?? 0)))),
  );
  return near.map((defect) => defect.id);
}

export interface ToLabel {
  readonly case: string;
  readonly print: string;
  readonly class: string;
  readonly severity: Finding["severity"];
  readonly title: string;
  readonly problem: string;
  readonly where: Finding["where"];
  readonly proposals: readonly string[];
}

const findingsOf = (trial: Trial): readonly Finding[] => trial.outcome.record?.review.findings ?? [];

/** Each finding of the trials that count, once for each case, with the defects that it may be. */
export function toLabel(cases: readonly SetCase[], runs: readonly Trial[]): readonly ToLabel[] {
  const found = new Map<string, ToLabel>();
  for (const trial of lastTries(runs).values()) {
    const defects = cases.find((item) => item.id === trial.case)?.defects ?? [];
    for (const finding of findingsOf(trial)) {
      const print = findingPrint(finding);
      const { severity, title, where } = finding;
      found.set(`${trial.case} ${print}`, {
        case: trial.case, print, class: finding.class, severity, title, problem: finding.problem, where, proposals: proposals(finding, defects),
      });
    }
  }
  return [...found.values()];
}

type Json = Readonly<Record<string, unknown>>;

const isJson = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const onlyKeys = (value: Json, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));
const REASON_LEAST = 10;

function labelFault(item: unknown, asked: readonly ToLabel[], cases: readonly SetCase[]): string | undefined {
  if (!isJson(item) || !onlyKeys(item, ["case", "print", "label", "reason"])) return "a label has the keys case, print, label and reason";
  const { case: name, print, label, reason } = item;
  if (!asked.some((entry) => entry.case === name && entry.print === print)) return "a label is for no finding of the comparison";
  const place = `the label of ${String(name)} ${String(print)}`;
  if (typeof reason !== "string" || reason.trim().length < REASON_LEAST) return `${place} needs a reason of at least ${String(REASON_LEAST)} characters`;
  if (label === "new" || label === "false") return undefined;
  const defects = cases.find((entry) => entry.id === name)?.defects ?? [];
  const known = isJson(label) && onlyKeys(label, ["defect"]) && defects.some((defect) => defect.id === label["defect"]);
  return known ? undefined : `${place} is not a defect of the case, \`new\` or \`false\``;
}

/** Why a finding has not one label, when each label is sound. */
function coverFaults(labels: readonly Label[], asked: readonly ToLabel[]): string[] {
  return asked.flatMap((entry) => {
    const count = labels.filter((item) => item.case === entry.case && item.print === entry.print).length;
    return count === 1 ? [] : [`${entry.case} ${entry.print} has ${String(count)} labels`];
  });
}

/** The labels of the file of a person, when each finding has one sound label. */
export function checkedLabels(value: unknown, asked: readonly ToLabel[], cases: readonly SetCase[]): { readonly labels: readonly Label[] } | Refused {
  if (!isJson(value) || !onlyKeys(value, ["format", "labels"]) || value["format"] !== 1 || !Array.isArray(value["labels"])) {
    return refused("COMPARE_LABELS", "the file is `{ format: 1, labels: [...] }`");
  }
  const items = value["labels"] as readonly unknown[];
  const unsound = items.flatMap((item) => labelFault(item, asked, cases) ?? []);
  const faults = unsound.length > 0 ? unsound : coverFaults(items as readonly Label[], asked);
  if (faults.length === 0) return { labels: items as readonly Label[] };
  return { problems: faults.map((message) => problem("COMPARE_LABELS", message, 1)) };
}

/** What one finding or one defect is counted as. */
interface Counted {
  readonly class: string;
  readonly severity: Defect["severity"];
  readonly first_seen?: Defect["first_seen"];
}

interface OfCase {
  readonly found: readonly Defect[];
  readonly missed: readonly Defect[];
  readonly displayed: number;
  readonly false: readonly Finding[];
  readonly new: readonly Finding[];
  readonly verdict: "right" | "wrong" | "none";
}

/** Whether the reviewer had the defect before its eyes; the record speaks only of the lines that the change adds or removes. */
function shown(record: ReviewRecord, defect: Defect): boolean {
  return defect.where.every(({ file, from, to }) => {
    const read = record.review.files.some((item) => item.path === file && item.read === "reviewed") && !record.seen.not_seen.includes(file);
    const hidden = record.seen.not_displayed.some((item) => item.path === file && item.ranges.some((range) => range.from <= to && range.to >= from));
    return read && !hidden;
  });
}

function ofCase(set: SetCase, trial: Trial, labels: ReadonlyMap<string, Label["label"]>): OfCase {
  const { record } = trial.outcome;
  const named = findingsOf(trial).map((finding) => ({ finding, label: labels.get(`${set.id} ${findingPrint(finding)}`) }));
  const matched = new Set(named.flatMap(({ label }) => (typeof label === "object" ? [label.defect] : [])));
  const missed = set.defects.filter((defect) => !matched.has(defect.id));
  // The rule of `decide` without a decision: a finding above low refuses.
  const expected = set.defects.some((defect) => defect.severity !== "low") ? "NO-GO" : "GO";
  return {
    found: set.defects.filter((defect) => matched.has(defect.id)),
    missed,
    displayed: record === null ? 0 : missed.filter((defect) => shown(record, defect)).length,
    false: named.filter(({ label }) => label === "false").map(({ finding }) => finding),
    new: named.filter(({ label }) => label === "new").map(({ finding }) => finding),
    verdict: record === null ? "none" : record.result.verdict === expected ? "right" : "wrong",
  };
}

const spread = (values: readonly number[]): Spread => ({ low: Math.min(...values), high: Math.max(...values) });

/** `runs` holds, for each run, the things counted in it. */
function tally(runs: readonly (readonly Counted[])[], seen: boolean): Tally {
  const count = (holds: (item: Counted) => boolean): Spread => spread(runs.map((items) => items.filter(holds).length));
  const classes = [...new Set(runs.flat().map((item) => item.class))];
  return {
    total: count(() => true),
    by_class: Object.fromEntries(classes.map((name) => [name, count((item) => item.class === name)])),
    by_severity: {
      high: count((item) => item.severity === "high"),
      medium: count((item) => item.severity === "medium"),
      low: count((item) => item.severity === "low"),
    },
    by_first_seen: seen ? { first_review: count((item) => item.first_seen === "first_review"), later: count((item) => item.first_seen === "later") } : null,
  };
}

const serious = (items: readonly Defect[]): number => items.filter((item) => item.severity !== "low").length;

/** `runs` holds, for each run, what each case of the group gave. */
function counts(runs: readonly (readonly OfCase[])[], cases: readonly SetCase[], cost: number): Counts {
  const each = <T>(of: (item: OfCase) => readonly T[]): T[][] => runs.map((items) => items.flatMap(of));
  const sum = (of: (item: OfCase) => number): Spread => spread(runs.map((items) => items.reduce((total, item) => total + of(item), 0)));
  const sheets = serious(cases.flatMap((item) => item.defects));
  const verdict = (name: OfCase["verdict"]): Spread => sum((item) => (item.verdict === name ? 1 : 0));
  return {
    found: tally(each((item) => item.found), true),
    missed: tally(each((item) => item.missed), true),
    false: tally(each((item) => item.false), false),
    new: tally(each((item) => item.new), false),
    share_found: sheets === 0 ? null : spread(runs.map((items) => serious(items.flatMap((item) => item.found)) / sheets)),
    false_a_case: cases.length === 0 ? null : spread(runs.map((items) => Math.max(...items.map((item) => item.false.length)))),
    missed_displayed: sum((item) => item.displayed),
    verdicts: { right: verdict("right"), wrong: verdict("wrong"), none: verdict("none") },
    cost_usd: cost,
  };
}

export interface ScoreInput {
  readonly comparison: Comparison;
  readonly cases: readonly SetCase[];
  readonly runs: readonly Trial[];
  readonly labels: Labels | null;
}

/** The counts of each version, computed from the kept files. */
export function scoreVersions({ comparison, cases, runs, labels }: ScoreInput): { readonly versions: readonly VersionCounts[] } | Refused {
  const planned = plannedTrials(comparison, runs);
  if (planned.some((item) => !item.done)) return refused("COMPARE_RUNS_MISSING", "a trial is missing or not done: run it with `--continue`");
  const given = new Map((labels?.labels ?? []).map((item) => [`${item.case} ${item.print}`, item.label]));
  const counted = planned.flatMap((item) => (item.last === undefined ? [] : [item.last]));
  if (labels === null || counted.some((trial) => findingsOf(trial).some((finding) => !given.has(`${trial.case} ${findingPrint(finding)}`)))) {
    return refused("COMPARE_LABELS_MISSING", "a finding has no label: give them with `fx review compare label`");
  }
  const chosen = cases.filter((item) => comparison.cases.includes(item.id));
  const group = (version: number, planted: boolean): Counts => {
    const held = chosen.filter((item) => item.planted === planted);
    const perRun = Array.from({ length: comparison.runs }, (_, index) =>
      held.flatMap((set) => {
        const trial = counted.find((item) => item.run === index + 1 && item.version === version && item.case === set.id);
        return trial === undefined ? [] : [ofCase(set, trial, given)];
      }),
    );
    const cost = moneySpent(runs.filter((trial) => trial.version === version && held.some((set) => set.id === trial.case)));
    return counts(perRun, held, cost);
  };
  return { versions: comparison.versions.map((_, version) => ({ version, real: group(version, false), planted: group(version, true) })) };
}

const range = (value: Spread | null): string => (value === null ? "none" : value.low === value.high ? String(value.low) : `${String(value.low)} to ${String(value.high)}`);

function countLines(name: string, item: Counts): string[] {
  const tallies = (["found", "missed", "false", "new"] as const).map((key) => `${key} ${range(item[key].total)}`);
  return [
    `  ${name}: ${tallies.join(", ")}`,
    `    share found ${range(item.share_found)}, false in one case ${range(item.false_a_case)}, missed though displayed ${range(item.missed_displayed)}`,
    `    verdicts: right ${range(item.verdicts.right)}, wrong ${range(item.verdicts.wrong)}, none ${range(item.verdicts.none)}; cost ${String(item.cost_usd)} USD`,
    ...(["found", "missed", "false", "new"] as const).map((key) => `    ${key}: ${JSON.stringify(item[key])}`),
  ];
}

/** What `compare show` prints: counts, and no text of a finding. */
export function comparisonText(comparison: Comparison, versions: readonly VersionCounts[]): string {
  const lines = [
    `comparison ${comparison.id}, set ${comparison.set_commit}, ${String(comparison.runs)} run(s), cases: ${comparison.cases.join(", ")}`,
    comparison.gate_sha256 === null ? "no threshold was on main" : `threshold on main: ${comparison.gate_sha256}`,
    ...(comparison.runs === 1 ? ["one run: the spread is not measured"] : []),
    ...versions.flatMap(({ version, real, planted }) => {
      const asked = comparison.versions[version];
      const name = asked === undefined ? "" : `${asked.text}:${asked.model}:${asked.effort}:${asked.mode}`;
      return [`version ${String(version)}: ${name}`, ...countLines("real", real), ...countLines("planted", planted)];
    }),
  ];
  return `${lines.join("\n")}\n`;
}

export const MEMORY_FACT = "withdrawn-findings";
const MEMORY_NOTE = "withdrawn before; data, not a rule";
const MEMORY_MOST = 20;
const TEXT_MOST = 500;
const VALUE_MOST = 80_000;

/** The records of one pull request; null for a journal that cannot be read. */
export type PastJournal = { readonly pr: number; readonly records: readonly { readonly at: string; readonly record: ReviewRecord }[] } | null;

const cut = (text: string): string => Array.from(text).slice(0, TEXT_MOST).join("");

function withdrawnOf(journal: NonNullable<PastJournal>, files: ReadonlySet<string>) {
  return journal.records.flatMap(({ at, record }, index) =>
    (record.review.rechecks ?? []).flatMap((recheck) => {
      // One that was refused is still open in the same record.
      if (recheck.result !== "withdrawn" || record.open.some((item) => item.finding.id === recheck.id)) return [];
      const earlier = journal.records.slice(0, index).toReversed().flatMap((item) => item.record.open);
      const finding = earlier.find((item) => item.finding.id === recheck.id)?.finding;
      const first = finding?.where[0];
      if (finding === undefined || first === undefined || !finding.where.some((place) => files.has(place.file))) return [];
      const told = { pr: journal.pr, class: finding.class, file: first.file, line: first.line ?? null, title: finding.title };
      return [{ at, told: { ...told, problem: cut(finding.problem), reason: cut(recheck.evidence) } }];
    }),
  );
}

/** The fact of the findings that were withdrawn before on the files of a change. */
export function memory(journals: readonly PastJournal[], files: readonly string[], at: string): Fact & { readonly value: string } {
  const wanted = new Set(files);
  const readable = journals.filter((item) => item !== null);
  const newest = readable
    .flatMap((journal) => withdrawnOf(journal, wanted))
    .sort((left, right) => right.at.localeCompare(left.at))
    .slice(0, MEMORY_MOST)
    .map((item) => item.told);
  const written = (): string => JSON.stringify({ note: MEMORY_NOTE, journals_left_out: journals.length - readable.length, findings: newest });
  let value = written();
  while (value.length > VALUE_MOST && newest.pop() !== undefined) value = written();
  return { name: MEMORY_FACT, command: "fx review", at, value };
}

/** Whether a memory has something to tell. */
export function tellsSomething(value: string): boolean {
  const { findings, journals_left_out: left } = JSON.parse(value) as { readonly findings: readonly unknown[]; readonly journals_left_out: number };
  return findings.length > 0 || left > 0;
}

const factsOf = (text: string): { readonly facts: readonly unknown[] } | undefined => {
  try {
    const value: unknown = JSON.parse(text);
    return isJson(value) && Array.isArray(value["facts"]) ? (value as { readonly facts: readonly unknown[] }) : undefined;
  } catch {
    return undefined;
  }
};

/** Whether a facts file of a caller has the fact that only `fx review` writes. */
export const namesMemory = (facts: string): boolean => (factsOf(facts)?.facts ?? []).some((item) => isJson(item) && item["name"] === MEMORY_FACT);

/** The facts file with one fact more. */
export function withFact(facts: string, fact: Fact): string {
  const read = factsOf(facts);
  return read === undefined ? facts : `${JSON.stringify({ ...read, facts: [...read.facts, fact] }, null, 2)}\n`;
}
