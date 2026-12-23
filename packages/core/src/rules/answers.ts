import { targetKind } from "@factory/kernel/src/gate/required-items.ts";
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { buildReport, type ReportGroup, type ReportOptions } from "@factory/kernel/src/measure/report.ts";
import { liveSteps, type StepName, type StepRecord } from "@factory/kernel/src/story/steps.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { type GateDetail, parseGate, parseRun, parseStep, type RecordRow, type StepDetail } from "./boundary.ts";
import type { ErrorCode } from "./responses.ts";
import type { StatusReport } from "./status.ts";

export interface CopyView {
  readonly importId: number | null;
  readonly importAt: string | null;
  readonly epoch: string;
}

export interface CopyCheck {
  /** In the milliseconds of the steady clock. */
  readonly startedAt: number;
  readonly checkedAt: string;
  readonly importId: number | null;
  readonly report: StatusReport | null;
}

export interface ProjectRow {
  readonly key: string;
  readonly records: number;
  readonly lastAt: string | null;
}

export interface TargetRow {
  readonly target: string;
  readonly records: number;
  readonly firstAt: string;
  readonly lastAt: string;
}

const CHECK_LIFE_MS = 5000;
export const CHECK_TIMEOUT_MS = 30_000;

export function checkUsable({ startedAt, importId }: Pick<CopyCheck, "startedAt" | "importId">, now: number, wanted: number | null): boolean {
  return now - startedAt <= CHECK_LIFE_MS && importId === wanted;
}

/** The timer of the limit cannot run during synchronous work, so the time is compared too. */
export function checkLate(startedAt: number, now: number): boolean {
  return now - startedAt >= CHECK_TIMEOUT_MS;
}

export function copyHeader({ report, checkedAt }: CopyCheck, view: CopyView) {
  const reasons = report === null ? ["CHECK_FAILED"] : [...new Set(report.problems.map(({ code }) => code))].sort();
  return { state: report?.state ?? "failed", reasons, epoch: view.epoch, last_import_at: view.importAt, checked_at: checkedAt };
}

export function readError(problems: readonly Problem[]): ErrorCode {
  return problems.some(({ code }) => code === "DATABASE_BUSY") ? "COPY_BUSY" : "INTERNAL";
}

export function statusData(report: StatusReport | null, visible: (project: string) => boolean) {
  if (report === null) return null;
  const { lastImport } = report;
  return {
    last_import: lastImport === null ? null : { at: lastImport.at, result: lastImport.result, code: lastImport.code },
    checkouts: report.checkouts.flatMap(({ project, importedCommit, currentCommit }) =>
      project !== null && visible(project) ? [{ project, imported_commit: importedCommit, current_commit: currentCommit }] : [],
    ),
  };
}

export function projectsData(projects: readonly ProjectRow[], visible: (project: string) => boolean) {
  return projects.filter(({ key }) => visible(key)).map(({ key, records, lastAt }) => ({ project: key, records, last_at: lastAt }));
}

function namesOf(target: string | null): { request: string | null; story: string | null } {
  const kind = target === null ? undefined : targetKind(target);
  if (target === null || kind === undefined) return { request: null, story: null };
  const [request = "", story = null] = target.split("/");
  return { request, story };
}

function recordView<T>(row: RecordRow, detail: T) {
  return { record: row.id, ...namesOf(row.target), at: row.at, on_main: row.onMain, detail };
}

function runDetail(run: RunRecord) {
  const { run_id, step, agent, attempt, engine_version, requested_model, effort, tokens, duration_ms, turns, cost_computed, cost_reported, status } = run;
  const reason_code = run.reason?.code ?? null;
  return { run_id, step, agent, attempt, engine_version, requested_model, effort, tokens, duration_ms, turns, cost_computed, cost_reported, status, reason_code };
}

export function runView(row: RecordRow) {
  const run = parseRun(row);
  return recordView(row, run === null ? null : runDetail(run));
}

export function gateView(row: RecordRow) {
  return recordView<GateDetail | null>(row, parseGate(row));
}

/** `rows` holds one more than `limit` when there is a next page. */
export function recordPage<T>(rows: readonly RecordRow[], limit: number, view: (row: RecordRow) => T): { data: T[]; next: string | null } {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  const next = rows.length > limit && last !== undefined ? `${last.at}~${String(last.id)}` : null;
  return { data: shown.map(view), next };
}

function numberOf(name: string): number {
  return Number(name.slice(name.indexOf("-") + 1));
}

interface Span {
  readonly first_at: string;
  readonly last_at: string;
  readonly records: number;
}

function spanOf(targets: readonly TargetRow[]): Span {
  return {
    first_at: targets.map(({ firstAt }) => firstAt).sort()[0] ?? "",
    last_at: targets.map(({ lastAt }) => lastAt).sort().at(-1) ?? "",
    records: targets.reduce((sum, { records }) => sum + records, 0),
  };
}

/** The requests that a record names, highest number first. */
export function requestViews(targets: readonly TargetRow[]) {
  const byRequest = new Map<string, TargetRow[]>();
  for (const row of targets) {
    const { request } = namesOf(row.target);
    if (request !== null) byRequest.set(request, [...(byRequest.get(request) ?? []), row]);
  }
  return [...byRequest]
    .sort(([a], [b]) => numberOf(b) - numberOf(a))
    .map(([request, own]) => ({ request, ...spanOf(own), stories: own.filter(({ target }) => namesOf(target).story !== null).length }));
}

export function requestPage(targets: readonly TargetRow[], limit: number, before: string | null) {
  const after = requestViews(targets).filter(({ request }) => before === null || numberOf(request) < numberOf(before));
  const data = after.slice(0, limit);
  return { data, next: after.length > limit ? (data.at(-1)?.request ?? null) : null };
}

interface Step {
  readonly view: { readonly record: number; readonly at: string; readonly on_main: boolean } & StepDetail;
  readonly record: StepRecord;
}

/** The steps the loop reads, oldest first. */
function liveViews(rows: readonly RecordRow[]): Step["view"][] {
  const steps = [...rows]
    .sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
    .flatMap((row): Step[] => {
      const detail = parseStep(row);
      if (detail === null || row.target === null) return [];
      const view = { record: row.id, at: row.at, on_main: row.onMain, ...detail };
      return [{ view, record: { at: row.at, level: "", target: row.target, step: detail.step as StepName } }];
    });
  const live = new Set(liveSteps(steps.map(({ record }) => record)));
  return steps.filter(({ record }) => live.has(record)).map(({ view }) => view);
}

function readableRuns(rows: readonly RecordRow[]): RunRecord[] {
  return rows.flatMap((row) => parseRun(row) ?? []);
}

export interface RequestRecords {
  readonly targets: readonly TargetRow[];
  /** The step records of the request and of its stories. */
  readonly steps: readonly RecordRow[];
  readonly runs: readonly RecordRow[];
}

function storyOf(request: string, row: TargetRow, { steps, runs }: RequestRecords) {
  const own = (rows: readonly RecordRow[]) => rows.filter(({ target }) => target === row.target);
  const ownSteps = own(steps);
  const ownRuns = own(runs);
  const live = liveViews(ownSteps);
  const last = live.at(-1);
  const unread = ownSteps.filter((step) => parseStep(step) === null).length + ownRuns.length - readableRuns(ownRuns).length;
  const view = {
    request,
    story: namesOf(row.target).story ?? "",
    ...spanOf([row]),
    landed_at: live.findLast(({ step }) => step === "landed")?.at ?? null,
    last_step: last === undefined ? null : { step: last.step, at: last.at },
    left_out: unread,
  };
  return { view, steps: live, runs: ownRuns };
}

function storiesOf(request: string, records: RequestRecords) {
  return records.targets
    .filter(({ target }) => namesOf(target).request === request && namesOf(target).story !== null)
    .sort((a, b) => numberOf(namesOf(a.target).story ?? "") - numberOf(namesOf(b.target).story ?? ""))
    .map((row) => storyOf(request, row, records));
}

/** Null when no record names the request. */
export function storiesData(request: string, records: RequestRecords) {
  if (!requestViews(records.targets).some((view) => view.request === request)) return null;
  return storiesOf(request, records).map(({ view }) => view);
}

export function storyData(request: string, story: string, records: RequestRecords) {
  const found = storiesOf(request, records).find(({ view }) => view.story === story);
  if (found === undefined) return null;
  const cost: ReportGroup | null = buildReport(readableRuns(found.runs), { by: "target", target: `${request}/${story}` }).groups[0] ?? null;
  return { ...found.view, steps: found.steps, cost };
}

export function requestData(request: string, { targets, runs }: Pick<RequestRecords, "targets" | "runs">) {
  const view = requestViews(targets).find((candidate) => candidate.request === request);
  if (view === undefined) return null;
  const readable = readableRuns(runs);
  const { groups } = buildReport(readable, { by: "request", target: request });
  const groupOf = (key: string) => groups.find((group) => group.key === key) ?? null;
  return { ...view, cost: { build: groupOf(request), gates: groupOf(`${request} gates`), left_out: runs.length - readable.length } };
}

export function costData(runs: readonly RecordRow[], options: ReportOptions) {
  const readable = readableRuns(runs).filter((run) => targetKind(run.target) !== undefined);
  const { by, target, groups } = buildReport(readable, options);
  return { by, target, groups, left_out: runs.length - readable.length };
}
