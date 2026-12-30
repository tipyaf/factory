import type { Trial, VersionCounts } from "./review-compare.ts";
import { dueProofs, unproved } from "./review-join.ts";
import type { KeptEntry, State } from "./review-journal.ts";
import { reviewKind } from "./review-round.ts";
import { gatePrint, type Comparison, type KeptVersion, type SetCase } from "./review-set.ts";
import type { ReviewFile, ReviewRecord } from "./review-shape.ts";

export interface GateAnswer {
  readonly answer: "closed" | "pass" | "refused";
  readonly why: string;
}

/** The version of now; its mode is always `one`. */
export type VersionOfNow = Pick<KeptVersion, "text_sha256" | "schema_sha256" | "model" | "effort">;

export type ReviewKind = "code" | "documents";

export interface Measured {
  readonly comparison: Comparison;
  /** The counts over all the cases; null when the comparison is not finished or is outside the measure. */
  readonly all: readonly VersionCounts[] | null;
  readonly of_kind: readonly VersionCounts[] | null;
}

export interface GateInput {
  /** The section `review` of `origin/main`. */
  readonly setting: unknown;
  readonly version: VersionOfNow | null;
  readonly comparisons: readonly Measured[];
  readonly records: readonly ReviewRecord[];
  /** That of `stateNow` for the head of the last record. */
  readonly state: State;
  /** The entry `kept` for the head, written after the last record. */
  readonly kept: KeptEntry | undefined;
  /** What `joinProof` says of the two heads of `kept`. */
  readonly join: { readonly joined: readonly string[] } | { readonly fault: string } | undefined;
  readonly head: string;
}

interface Threshold {
  readonly min_found: number;
  readonly max_false: number;
}

type Json = Readonly<Record<string, unknown>>;

const isMap = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): boolean => typeof value === "string";
const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every(isText);

/** Why a kept `comparison.json` cannot be relied on; with no run, no trial would be asked for. */
export function comparisonFault(value: unknown): string | undefined {
  if (!isMap(value)) return "it is not a map";
  const { runs, versions } = value;
  const wrong = ["id", "started_at", "set_commit"].find((key) => !isText(value[key])) ?? ["set_cases", "cases"].find((key) => !isTexts(value[key]));
  if (wrong !== undefined) return `it has no sound \`${wrong}\``;
  if (!Number.isInteger(runs) || (runs as number) < 1) return "it has no sound `runs`";
  return Array.isArray(versions) && versions.every(isMap) ? undefined : "it has no sound `versions`";
}

const isLabel = (item: unknown): boolean => {
  if (!isMap(item) || !isText(item["case"]) || !isText(item["print"])) return false;
  const { label } = item;
  return label === "new" || label === "false" || (isMap(label) && isText(label["defect"]));
};

/** Why a kept `labels.json` is no file of labels. */
export function labelsFault(value: unknown): string | undefined {
  const sound = isMap(value) && value["format"] === 1 && Array.isArray(value["labels"]) && value["labels"].every(isLabel);
  return sound ? undefined : "it is not a file of labels";
}

const closed = (why: string): GateAnswer => ({ answer: "closed", why });
const refused = (why: string): GateAnswer => ({ answer: "refused", why });
const pass = (why: string): GateAnswer => ({ answer: "pass", why });

/** The answer that the setting alone gives, when it gives one. */
export function settingAnswer(setting: unknown): GateAnswer | undefined {
  const read = gatePrint(setting);
  if ("why" in read) return refused(read.why);
  return read.print === null ? closed("no threshold is decided") : undefined;
}

const isNow = (version: KeptVersion, now: VersionOfNow): boolean =>
  version.mode === "one" && version.text_sha256 === now.text_sha256 && version.schema_sha256 === now.schema_sha256 && version.model === now.model && version.effort === now.effort;

const isFull = ({ set_cases: set, cases }: Comparison): boolean => set.every((id) => cases.includes(id));

/** The full comparisons of the version of now that have the print and the set of the newest one, the newest first. */
export function measureOf(comparisons: readonly Comparison[], version: VersionOfNow): readonly Comparison[] {
  const full = comparisons
    .filter((item) => isFull(item) && item.versions.some((kept) => isNow(kept, version)))
    .sort((left, right) => right.started_at.localeCompare(left.started_at));
  const newest = full[0];
  return full.filter((item) => item.gate_sha256 === newest?.gate_sha256 && item.set_commit === newest.set_commit);
}

export function changeKind(files: readonly ReviewFile[], last: ReviewRecord | undefined): ReviewKind {
  return last?.envelope.review_kind === "code" ? "code" : reviewKind(files);
}

/** The cases that a trial reviewed with this kind, and those without any record. */
export function casesOfKind(cases: readonly SetCase[], runs: readonly Trial[], kind: ReviewKind): readonly SetCase[] {
  return cases.filter((item) => {
    const kinds = runs.flatMap((trial) => (trial.case === item.id ? (trial.outcome.record?.envelope.review_kind ?? []) : []));
    return kinds.length === 0 || kinds.includes(kind);
  });
}

/** The real counts of the versions that are the one of now. */
function countsNow(comparison: Comparison, counts: readonly VersionCounts[], now: VersionOfNow): VersionCounts["real"][] {
  return counts.flatMap(({ version, real }) => {
    const kept = comparison.versions[version];
    return kept !== undefined && isNow(kept, now) ? [real] : [];
  });
}

const reaches = ({ share_found: share, false_a_case: wrong }: VersionCounts["real"], { min_found, max_false }: Threshold): boolean =>
  (share === null || share.low >= min_found) && (wrong === null || wrong.high <= max_false);

/** Why the measure does not open the gate. */
function measureAnswer({ setting, comparisons }: GateInput, now: VersionOfNow): GateAnswer | undefined {
  const measure = measureOf(comparisons.map((item) => item.comparison), now);
  const print = gatePrint(setting);
  if (measure.length === 0) return closed("this version was not measured");
  if ("why" in print || measure[0]?.gate_sha256 !== print.print) return closed("the threshold was not on main when the measure started");
  const all: VersionCounts["real"][] = [];
  const ofKind: VersionCounts["real"][] = [];
  for (const comparison of measure) {
    const found = comparisons.find((item) => item.comparison.id === comparison.id);
    if (!found?.all || !found.of_kind) return closed(`the measure is not finished: ${comparison.id}`);
    all.push(...countsNow(comparison, found.all, now));
    ofKind.push(...countsNow(comparison, found.of_kind, now));
  }
  if (ofKind.every((counts) => counts.share_found === null)) return closed("no case of this kind was measured");
  const { gate } = setting as { readonly gate: Threshold };
  return [...all, ...ofKind].every((counts) => reaches(counts, gate)) ? undefined : closed("the threshold is not reached");
}

const isMeasured = ({ made_by: by, model, envelope }: ReviewRecord, now: VersionOfNow): boolean =>
  by === "run" && model === now.model && envelope.effort === now.effort && envelope.mode === "one";

function olderParts(records: readonly ReviewRecord[], now: VersionOfNow): string {
  const parts = (["text", "schema"] as const).filter((part) => records.some(({ envelope }) => envelope[`${part}_sha256`] !== now[`${part}_sha256`]));
  return parts.length === 0 ? "" : `, made with an older review ${parts.join(" and ")} of main`;
}

function keptAnswer({ records, state, join, head }: GateInput, kept: KeptEntry): GateAnswer {
  if (!("verdict" in state) || state.verdict !== "GO") return refused(`${kept.from} has no GO that can be kept`);
  if (join === undefined) return refused(`the join of ${head} is not proved`);
  if ("fault" in join) return refused(join.fault);
  const left = unproved(dueProofs(records), kept.replays, head);
  return left.length > 0 ? refused(`the proof of ${left.join(", ")} is not \`gone\` on ${head}`) : pass(`GO kept from ${kept.from}`);
}

function openAnswer(input: GateInput, now: VersionOfNow): GateAnswer {
  const { records, state, kept, head } = input;
  const last = records.at(-1);
  if (last === undefined || !("verdict" in state)) return refused("there is no record");
  if (state.verdict === "NO-GO") return refused(`the verdict is NO-GO on ${last.envelope.head}`);
  const reviewed = last.envelope.head;
  const keptFor = kept?.head === head && kept.from === reviewed ? kept : undefined;
  if (head !== reviewed && keptFor === undefined) return refused(`${head} is not the reviewed head, and no GO is kept for it`);
  if (!records.every((record) => isMeasured(record, now))) return closed("the review of this head is not the measured one");
  if (head !== reviewed && keptFor !== undefined) return keptAnswer(input, keptFor);
  return pass(`${state.verdict} of ${head}${olderParts(records, now)}`);
}

/** The answer of the gate: whether it is open, then what it says of the head. */
export function gateAnswer(input: GateInput): GateAnswer {
  const first = settingAnswer(input.setting);
  if (first !== undefined) return first;
  const { version } = input;
  if (version === null) return refused("the version of now is not known");
  return measureAnswer(input, version) ?? openAnswer(input, version);
}
