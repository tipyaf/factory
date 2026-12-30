import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { checkGateRecord } from "../gate/fingerprint.ts";
import { DOSSIER_FILES } from "../gate/request-files.ts";
import { gateStatus, latestRecord } from "../gate/run.ts";
import type { Stage } from "../gate/required-items.ts";
import { requestStatus, type StatusFacts } from "../measure/status.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { readScreen } from "../state/screen-question.ts";
import { STEPS_FILE } from "../state/steps.ts";
import { answeredSinceRefusal } from "../story/bug-design.ts";
import { askedStages, specsPending } from "../story/stage-question.ts";
import { designReadiness } from "../story/design.ts";
import { gateFact, standing, type Facts, type GateFact, type Standing, type StoryFact } from "../story/schedule.ts";
import type { ScheduleProblem } from "../story/schedule-format.ts";
import type { StepRecord } from "../story/steps.ts";
import { git } from "../git/git.ts";
import { parseSpecText } from "../spec/read.ts";
import { readLoopConfig } from "../story/config.ts";
import { footprintOf, parallelGroups } from "../story/footprint.ts";
import { pausedUntil } from "../story/run.ts";
import type { WorldRequest } from "../story/schedule-plan.ts";
import { distinctProblems, requestIds } from "../story/schedule-format.ts";
import {
  type Backlog,
  type DeliveredInput,
  baseMovedFiles,
  filesToTake,
  isDelivered,
  isInFlight,
  latestPause,
  predictedOf,
  requestHold,
  scheduleClass,
} from "../story/schedule-world.ts";
import type { AmendStory } from "../story/amend.ts";
import { AMENDMENTS_FILE, requestStories } from "./amend.ts";
import { sameHeads, walkSameHeads } from "./state-commit.ts";

export interface StandingRead {
  readonly standing: Standing | undefined;
  readonly problems: readonly ScheduleProblem[];
}

const CODE = "SCHEDULE_STATE_INVALID";
const QUESTIONS_FILE = ".factory/state/questions.jsonl";

function invalid(path: string, line: number, message: string): ScheduleProblem {
  return { path, line, code: CODE, message };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isGateRecord(value: unknown): boolean {
  return isObject(value) && typeof value["stage"] === "string" && typeof value["target"] === "string" && isObject(value["fingerprints"]);
}

function isStepRecord(value: unknown): boolean {
  return isObject(value) && typeof value["step"] === "string" && typeof value["target"] === "string";
}

type Amendment = Parameters<typeof specsPending>[1][number];

function isAmendment(value: unknown): boolean {
  return isObject(value) && typeof value["target"] === "string" && typeof value["at"] === "string";
}

/** The text of a file; a missing file is empty, any other failure is a problem. */
async function readFileText(root: string, path: string): Promise<{ text: string } | { error: string }> {
  try {
    return { text: await readFile(join(root, path), "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: "" };
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function readRecords<T>(root: string, path: string, valid: (value: unknown) => boolean, problems: ScheduleProblem[]): Promise<T[]> {
  const read = await readFileText(root, path);
  if ("error" in read) {
    problems.push(invalid(path, 1, read.error));
    return [];
  }
  const records: T[] = [];
  const lines = read.text.split("\n");
  for (const [index, text] of lines.entries()) {
    if (text.trim() === "") continue;
    try {
      // Only the last line can be torn: any other one is read strictly.
      const [record] = parseJsonLines<T>(text, { strict: index < lines.length - 1 });
      if (record === undefined) continue;
      if (!valid(record)) {
        problems.push(invalid(path, index + 1, `line ${String(index + 1)} is not a record`));
        return [];
      }
      records.push(record);
    } catch {
      problems.push(invalid(path, index + 1, `invalid JSON on line ${String(index + 1)}`));
      return [];
    }
  }
  return records;
}

/** The dossier files that exist and that the record does not fingerprint. */
async function unrecorded(root: string, request: string, record: GateRecord): Promise<string[]> {
  const folder = `.factory/requests/${request}/dossier`;
  const listed = await nodeFs.list(join(root, folder));
  return DOSSIER_FILES.filter((name) => listed.includes(name))
    .map((name) => `${folder}/${name}`)
    .filter((path) => !Object.hasOwn(record.fingerprints, path));
}

async function gateFactOf(
  root: string,
  records: readonly GateRecord[],
  target: string,
  stage: Stage,
  status: Partial<Record<Stage, GateRecord | null>>,
  questions: readonly Readonly<Record<string, unknown>>[],
): Promise<GateFact> {
  const latest = latestRecord(records, stage, target);
  const passing = (status[stage] ?? null) !== null;
  let changed: string[] = [];
  if (latest !== undefined && !passing) {
    changed = (await checkGateRecord(latest, root, nodeFs)).flatMap((item) => (item.path === undefined ? [] : [item.path]));
    const request = target.split("/")[0] ?? target;
    const dossier = stage === "design" || (stage === "breakdown" && (await nodeFs.isDirectory(join(root, `.factory/requests/${request}/dossier`))));
    if (dossier) changed.push(...(await unrecorded(root, request, latest)));
    if (answeredSinceRefusal({ request, refusal: latest, questions })) changed.push(QUESTIONS_FILE);
  }
  return gateFact({ result: latest?.result, passing, changed });
}

async function exists(root: string, path: string): Promise<boolean> {
  return (await nodeFs.readText(join(root, path))) !== undefined;
}

/** Builds REQ-044's facts from the working tree and asks `requestStatus` which stories landed and whether the pull request is open. */
function landedFacts(request: string, stories: readonly string[], steps: readonly StepRecord[], gates: readonly GateRecord[]): { landed: (id: string) => boolean; prOpened: boolean } {
  const facts: StatusFacts = {
    plan: { lots: [] },
    requests: { [request]: { folder: true, wave: "", stories } },
    sources: [{ name: "working tree", main: false, steps, runs: [], gates }],
    branches: {},
    reviews: [],
    ahead: [],
  };
  const status = requestStatus(facts, request);
  const url = (status as { readonly url?: unknown }).url;
  return { landed: (id) => !status.remaining.includes(id), prOpened: status.state === "pr_open" && typeof url === "string" && url !== "" };
}

interface StateRead {
  readonly records: readonly GateRecord[];
  readonly steps: readonly StepRecord[];
  readonly questions: readonly Record<string, unknown>[];
  readonly amendments: readonly Amendment[];
  /** The problems of the gate and step records, which the world reports even with no request. */
  readonly problems: readonly ScheduleProblem[];
  /** The same, then those of the questions and the amendments. */
  readonly allProblems: readonly ScheduleProblem[];
}

async function readState(root: string): Promise<StateRead> {
  const problems: ScheduleProblem[] = [];
  const records = await readRecords<GateRecord>(root, GATES_FILE, isGateRecord, problems);
  const steps = await readRecords<StepRecord>(root, STEPS_FILE, isStepRecord, problems);
  const questionProblems: ScheduleProblem[] = [];
  const questions = await readRecords<Record<string, unknown>>(root, QUESTIONS_FILE, isObject, questionProblems);
  const amendments = await readRecords<Amendment>(root, AMENDMENTS_FILE, isAmendment, questionProblems);
  return { records, steps, questions, amendments, problems, allProblems: [...problems, ...questionProblems] };
}

/** The standing of a request, read from the gate and step records and the files of the working tree; no standing (and a problem) when a file cannot be read. */
export async function readStanding(root: string, request: string): Promise<StandingRead> {
  return standingFrom(root, request, await readState(root));
}

async function standingFrom(root: string, request: string, state: StateRead): Promise<StandingRead> {
  const { records, steps, questions } = state;
  const problems = [...state.allProblems];
  const folder = `.factory/requests/${request}`;
  if (!(await exists(root, `${folder}/request.md`))) problems.push(invalid(`${folder}/request.md`, 1, "request.md not found"));
  let ids: string[] = [];
  try {
    await readdir(join(root, folder, "stories")).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });
    ids = (await requestStories(root, request)).map((story) => story.id);
  } catch (error) {
    problems.push(invalid(`${folder}/stories`, 1, error instanceof Error ? error.message : String(error)));
  }
  if (problems.length > 0) return { standing: undefined, problems };

  const status = await gateStatus(records, request, root, nodeFs);
  const gate = (stage: Stage): Promise<GateFact> => gateFactOf(root, records, request, stage, status, questions);
  const { landed, prOpened } = landedFacts(request, ids, steps, records);
  const stories: StoryFact[] = [];
  for (const id of ids) {
    const target = `${request}/${id}`;
    stories.push({ id, gate: await gateFactOf(root, records, target, "specs", await gateStatus(records, target, root, nodeFs), questions), landed: landed(id) });
  }
  const listed = await nodeFs.list(join(root, folder, "dossier"));
  const dossier = await nodeFs.isDirectory(join(root, folder, "dossier"));
  const present = DOSSIER_FILES.filter((name) => listed.includes(name)).map((name) => `${folder}/dossier/${name}`);
  const screen = await readScreen(root, request, questions);
  const gates = { design: await gate("design"), breakdown: await gate("breakdown"), architecture: await gate("architecture"), specs: await gate("specs"), acceptance: await gate("acceptance") };
  const branch = await branchFacts(root, request, ids, steps, gates.acceptance.state === "passing");
  const facts: Facts = {
    ...branch,
    ...(screen === undefined ? {} : { screen }),
    gates,
    designValidated: designReadiness({ gate: status["design"] ?? null, steps, request, present }).ready,
    outputs: {
      dossier,
      breakdown: await exists(root, `${folder}/breakdown.md`),
      architecture: await exists(root, `${folder}/architecture.md`),
      specsChecklist: await exists(root, `${folder}/checklists/specs.yaml`),
    },
    stories,
    prOpened,
    specsPending: specsPending(steps, state.amendments, request),
    asked: askedStages(questions, records, state.amendments, request),
  };
  return { standing: standing(request, facts), problems };
}

/** What the integration branch says of a request with no recorded pull request: `main` to take, a check of another head. */
async function branchFacts(root: string, request: string, ids: readonly string[], steps: readonly StepRecord[], accepted: boolean): Promise<Pick<Facts, "mainMoved" | "checkedElsewhere">> {
  const own = steps.filter((record) => record.target === request);
  if (own.some((record) => record.step === "pr_opened")) return {};
  const tip = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/fx/${request}/integration`], root)).stdout.trim();
  if (tip === "") return {};
  const main = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  // An unreadable story file is reported by the world; here it only makes the footprint unknown.
  const files = await readStoryFiles(root, request, ids, []);
  const footprint = footprintOf(ids.map((id) => files.find((file) => file.id === id) ?? { id, predictedFiles: undefined }));
  const mainMoved = filesToTake(await changedOnMain(root, request, main), footprint).length > 0;
  if (!accepted) return { mainMoved };
  const head = own.filter((record) => record.step === "request_checked").at(-1)?.head;
  return { mainMoved, checkedElsewhere: head === undefined || !(await sameHeads(root, tip)).has(head) };
}

/** The folders of `.factory/requests` that hold a `request.md`, in numeric order. */
export async function listRequests(root: string): Promise<string[]> {
  const names = await readdir(join(root, ".factory", "requests")).catch(() => []);
  const found: string[] = [];
  for (const name of requestIds(names)) {
    if (await exists(root, `.factory/requests/${name}/request.md`)) found.push(name);
  }
  return found;
}

export interface World {
  readonly requests: readonly WorldRequest[];
  readonly problems: readonly ScheduleProblem[];
}

interface StoryFile {
  readonly id: string;
  readonly predictedFiles: readonly string[] | undefined;
}

/** The stories' predicted files, read from the front matter; a file that is not YAML is a problem. */
async function readStoryFiles(root: string, request: string, ids: readonly string[], problems: ScheduleProblem[]): Promise<StoryFile[]> {
  const stories: StoryFile[] = [];
  for (const id of ids) {
    const path = `.factory/requests/${request}/stories/${id}.md`;
    const read = await readFileText(root, path);
    if ("error" in read) {
      problems.push(invalid(path, 1, read.error));
      continue;
    }
    const parsed = parseSpecText(read.text);
    if (!parsed.ok) {
      problems.push(invalid(path, parsed.problems[0]?.line ?? 1, `${parsed.problems[0]?.code ?? "FRONT_MATTER"}: ${parsed.problems[0]?.message ?? "not readable"}`));
      continue;
    }
    stories.push({ id, predictedFiles: predictedOf(parsed.file.frontMatter["predicted_files"]) });
  }
  return stories;
}

export async function branchStateOf(root: string, ref: string, main: string, env: Readonly<Record<string, string>> = {}): Promise<DeliveredInput["branch"] | "unread"> {
  const found = await git(["rev-parse", "--verify", "--quiet", ref], root, env);
  if (found.code !== 0) return "absent";
  const merged = async (commit: string): Promise<boolean> => (await git(["merge-base", "--is-ancestor", commit, main], root, env)).code === 0;
  if (await merged(ref)) return "ancestor";
  // State commits aside: the last of the same heads is the first commit that is not one.
  const tip = found.stdout.trim();
  const { heads, unread } = await walkSameHeads(root, tip, env);
  const content = [...heads].at(-1) ?? tip;
  if (content !== tip && (await merged(content))) return "ancestor";
  return unread ? "unread" : "ahead";
}

/** The files `main` changed since the branch left it. */
async function changedOnMain(root: string, request: string, main: string): Promise<string[]> {
  const base = await git(["merge-base", `refs/heads/fx/${request}/integration`, main], root);
  if (base.code !== 0) return [];
  const diff = await git(["-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", base.stdout.trim(), main], root);
  return diff.code === 0 ? diff.stdout.split("\n").filter((line) => line !== "") : [];
}

/** Every request folder with its standing, footprint, and what git and the records say of it; no request of a failing read is returned beyond the problems. */
export async function readWorld(root: string, clock: () => string, backlog: Backlog = { order: [], after: {} }): Promise<World> {
  const state = await readState(root);
  const { records: gates, steps } = state;
  const problems = [...state.problems];
  const main = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  const now = clock();
  const requests: WorldRequest[] = [];
  for (const request of await listRequests(root)) {
    const read = await standingFrom(root, request, state);
    problems.push(...read.problems);
    let stories: AmendStory[];
    try {
      stories = await requestStories(root, request);
    } catch {
      continue;
    }
    const files = await readStoryFiles(root, request, stories.map((story) => story.id), problems);
    if (read.standing === undefined || files.length !== stories.length) continue;
    const ids = stories.map((story) => story.id);
    const targets = new Set([request, ...ids.map((id) => `${request}/${id}`)]);
    const { landed } = landedFacts(request, ids, steps, gates);
    const branchRead = await branchStateOf(root, `refs/heads/fx/${request}/integration`, main);
    const branch = branchRead === "unread" ? "ahead" : branchRead;
    const delivered = isDelivered({ stories: ids.length, landed: ids.filter(landed).length, branch });
    const started = steps.filter((record) => record.step === "started" && targets.has(record.target)).length;
    const footprint = footprintOf(files);
    const paused = latestPause([...targets].flatMap((target) => pausedUntil(steps, target, now) ?? []), now);
    const hold = requestHold(steps, request);
    const records = [...gates, ...steps].some((record) => targets.has(record.target));
    const baseMoved = delivered || branch === "absent" ? [] : baseMovedFiles(await changedOnMain(root, request, main), footprint);
    requests.push({
      request,
      standing: read.standing,
      footprint,
      groups: parallelGroups(stories).groups,
      delivered,
      inFlight: isInFlight({ delivered, started }),
      ignored: scheduleClass({ listed: backlog.order.includes(request), records, delivered }) === "ignored",
      baseMoved,
      ...(paused === undefined ? {} : { pausedUntil: paused }),
      held: hold.held,
      ...(hold.blocked === undefined ? {} : { blocked: hold.blocked }),
    });
  }
  return { requests, problems: distinctProblems(problems) };
}
