import { realpath } from "node:fs/promises";
import { join } from "node:path";
import type { DocFacts } from "../check/doc-invariants.ts";
import { gateStatus } from "../gate/run.ts";
import { requestStatus, undecidedMerges } from "../measure/status.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git } from "../git/git.ts";
import { parseRecords, waveOf } from "../measure/status-format.ts";
import type { BranchTip, RecordSource, RequestFacts, StatusFacts } from "../measure/status.ts";
import type { RunRecord } from "../measure/record.ts";
import type { ExitFacts } from "../check/exit-check.ts";
import { problem } from "../spec/common.ts";
import { readProjectLevel } from "../spec/project.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord } from "../state/records.ts";
import { readLoopConfig } from "../story/config.ts";
import type { StepRecord } from "../story/steps.ts";
import { readPlan, storyCounts } from "./plan-file.ts";
import { branchStateOf } from "./schedule-state.ts";

const STEPS = ".factory/state/steps.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const GATES = ".factory/state/gates.jsonl";
const STATE = ".factory/state";
const WAVES = "docs/bootstrap/03-waves.md";
const REQUESTS = ".factory/requests";
const REVIEWS = "docs/bootstrap/reviews";
const INTEGRATION = /^refs\/(?:heads|remotes\/origin)\/fx\/(REQ-\d+)\/integration$/;
const LOCAL_INTEGRATION = /^refs\/heads\/fx\/(REQ-\d+)\/integration$/;
/** Git never fetches a missing object: a partial clone is read as it is. */
const NO_FETCH = { GIT_NO_LAZY_FETCH: "1" };

export interface StatusReadOptions {
  /** Other clones of the repository, read with `git -C`. */
  readonly clones: readonly string[];
  /** Leave out the lines of `main` that are not JSON objects, and report a broken other source instead of stopping (`fx status check`). */
  readonly lenient?: boolean;
}

export type StatusRead =
  | { readonly ok: true; readonly facts: StatusFacts; readonly main: { readonly ref: string; readonly sha: string }; readonly sourceProblems: readonly Problem[] }
  | { readonly ok: false; readonly usage: boolean; readonly problems: readonly Problem[] };

/** The text of `path` at `ref` in the repository `cwd`; undefined when the path does not exist there. */
async function show(cwd: string, ref: string, path: string): Promise<string | undefined> {
  const result = await git(["show", `${ref}:${path}`], cwd, NO_FETCH);
  return result.code === 0 ? result.stdout : undefined;
}

/** The entry names of the folder `path` at `ref`; empty when it does not exist there. */
async function names(cwd: string, ref: string, path: string): Promise<string[]> {
  const result = await git(["ls-tree", "--name-only", `${ref}:${path}`], cwd, NO_FETCH);
  return result.code === 0 ? result.stdout.split("\n").filter((name) => name !== "") : [];
}

interface Files {
  readonly steps: readonly StepRecord[];
  readonly runs: readonly RunRecord[];
  readonly gates: readonly GateRecord[];
}

/** The lines of `text` that are JSON objects; the others are left out. */
function parseLenient(text: string): { ok: true; records: unknown[] } {
  const records: unknown[] = [];
  for (const line of text.split("\n")) {
    const one = parseRecords(line);
    if (one.ok) records.push(...one.records);
  }
  return { ok: true, records };
}

/** The three record files at `ref`, or the problem of the first line that is not JSON. */
async function recordsAt(cwd: string, ref: string, name: string, lenient = false): Promise<{ files: Files } | { problem: Problem }> {
  const read: Record<string, readonly unknown[]> = {};
  for (const file of [STEPS, RUNS, GATES]) {
    const entry = await git(["ls-tree", ref, "--", file], cwd, NO_FETCH);
    const object = entry.code === 0 ? /^\S+ blob (\S+)\t/.exec(entry.stdout)?.[1] : undefined;
    if (object !== undefined && (await git(["cat-file", "-e", object], cwd, NO_FETCH)).code !== 0) {
      return { problem: problem("STATUS_RECORDS_INVALID", `${name}: ${file} cannot be read, its object is absent`, 1) };
    }
    const text = (await show(cwd, ref, file)) ?? "";
    const parsed = lenient ? parseLenient(text) : parseRecords(text);
    if (!parsed.ok) {
      return { problem: problem("STATUS_RECORDS_INVALID", `${name}: ${file} line ${String(parsed.line)} is not a JSON record`, parsed.line) };
    }
    read[file] = parsed.records;
  }
  return { files: { steps: (read[STEPS] ?? []) as StepRecord[], runs: (read[RUNS] ?? []) as RunRecord[], gates: (read[GATES] ?? []) as GateRecord[] } };
}

async function mainRef(root: string, branch: string): Promise<{ ref: string; sha: string } | undefined> {
  for (const [ref, full] of [
    [`origin/${branch}`, `refs/remotes/origin/${branch}`],
    [branch, `refs/heads/${branch}`],
  ] as const) {
    const found = await git(["rev-parse", "--verify", "--quiet", `${full}^{commit}`], root);
    if (found.code === 0) return { ref, sha: found.stdout.trim() };
  }
  return undefined;
}

async function requestFacts(root: string, sha: string): Promise<Record<string, RequestFacts>> {
  const requests: Record<string, RequestFacts> = {};
  for (const id of (await names(root, sha, REQUESTS)).filter((name) => /^REQ-\d+$/.test(name))) {
    const wave = waveOf((await show(root, sha, `${REQUESTS}/${id}/request.md`)) ?? "");
    const stories = (await names(root, sha, `${REQUESTS}/${id}/stories`)).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
    requests[id] = { folder: true, wave, stories };
  }
  return requests;
}

/** The commit time of `ref`, as an ISO UTC time like the records'. */
async function tipTime(cwd: string, ref: string): Promise<string> {
  const seconds = Number((await git(["show", "-s", "--format=%ct", ref], cwd, NO_FETCH)).stdout.trim());
  return new Date(seconds * 1000).toISOString();
}

/**
 * The facts of `fx status`, read with git only: no fetch, no network, nothing written. The main source is
 * `origin/<main>` when it exists, else `<main>`; branch sources are the integration branches of the repository and of each clone.
 */
export async function readStatusFacts(root: string, options: StatusReadOptions): Promise<StatusRead> {
  for (const clone of options.clones) {
    const top = await git(["rev-parse", "--show-toplevel"], clone, NO_FETCH);
    const real = await realpath(clone).catch(() => undefined);
    if (top.code !== 0 || real === undefined || top.stdout.trim() !== real) {
      return { ok: false, usage: true, problems: [problem("STATUS_CLONE_INVALID", `--clone ${clone} is not the top level of a git repository`, 1)] };
    }
  }
  const planRead = await readPlan(root);
  if (planRead.plan === undefined) return { ok: false, usage: false, problems: planRead.problems };
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
  const main = await mainRef(root, config.mainBranch);
  if (main === undefined) {
    return { ok: false, usage: true, problems: [problem("STATUS_MAIN_MISSING", `the main branch ${config.mainBranch} does not exist in ${root}`, 1)] };
  }

  const sources: RecordSource[] = [];
  const mainRecords = await recordsAt(root, main.sha, "main", options.lenient === true);
  if ("problem" in mainRecords) return { ok: false, usage: false, problems: [mainRecords.problem] };
  sources.push({ name: "main", main: true, ...mainRecords.files });

  const requests = await requestFacts(root, main.sha);
  const reviews = (await names(root, main.sha, REVIEWS)).flatMap((name) => (/^W\d+\.md$/.test(name) ? [name.slice(0, -3)] : []));
  const branches: Record<string, BranchTip[]> = {};
  const sourceProblems: Problem[] = [];
  const ahead = new Set<string>();
  const unread = new Set<string>();

  const places = [{ cwd: root, prefix: "" }, ...options.clones.map((clone) => ({ cwd: clone, prefix: `${clone}:` }))];
  for (const { cwd, prefix } of places) {
    const listed = await git(["for-each-ref", "--format=%(refname)", "refs/heads/fx", "refs/remotes/origin/fx"], cwd, NO_FETCH);
    for (const ref of listed.stdout.split("\n")) {
      const request = (prefix === "" ? INTEGRATION : LOCAL_INTEGRATION).exec(ref)?.[1];
      if (request === undefined) continue;
      // A clone's branches do not make a request ahead.
      const branch = prefix === "" ? await branchStateOf(root, ref, main.sha, NO_FETCH) : undefined;
      if (branch === "ahead") ahead.add(request);
      if (branch === "unread") unread.add(request);
      const name = `${prefix}${ref}`;
      const records = await recordsAt(cwd, ref, name);
      if ("problem" in records) {
        if (options.lenient !== true) return { ok: false, usage: false, problems: [records.problem] };
        sourceProblems.push(records.problem);
        continue;
      }
      sources.push({ name, main: false, ...records.files });
      (branches[request] ??= []).push({ name, tip: await tipTime(cwd, ref) });
    }
  }

  const facts: StatusFacts = { plan: planRead.plan, requests, sources, branches, reviews, ahead: [...ahead] };
  const undecided = undecidedMerges(facts, [...unread]).map((request) =>
    problem("STATUS_RECORDS_INVALID", `${request}: whether its integration branch holds code that ${main.ref} does not cannot be told, an object is absent`, 1),
  );
  if (undecided.length > 0 && options.lenient !== true) return { ok: false, usage: false, problems: undecided };
  sourceProblems.push(...undecided);

  return { ok: true, main, facts: { ...facts, ahead: [...new Set([...ahead, ...unread])] }, sourceProblems };
}

export type ExitRead = Exclude<StatusRead, { ok: true }> | { readonly ok: true; readonly facts: ExitFacts; readonly main: { readonly ref: string; readonly sha: string }; readonly sourceProblems: readonly Problem[] };

/** The facts of `fx status check`: those of `fx status`, the main branch's `.factory/state/*.jsonl` files, its project level and its 03-waves. */
export async function readExitFacts(root: string, options: StatusReadOptions & { readonly commands?: readonly string[] }): Promise<ExitRead> {
  const read = await readStatusFacts(root, { ...options, lenient: true });
  if (!read.ok) return read;
  const { sha } = read.main;
  const stateFiles: Record<string, string> = {};
  for (const name of (await names(root, sha, STATE)).filter((entry) => entry.endsWith(".jsonl"))) {
    stateFiles[`${STATE}/${name}`] = (await show(root, sha, `${STATE}/${name}`)) ?? "";
  }
  const autonomyLevel = readProjectLevel((await show(root, sha, ".factory/project.yaml")) ?? "");
  const wavesDoc = (await nodeFs.readText(join(root, WAVES))) ?? "";
  const counts = await storyCounts(root, [...new Set(read.facts.plan.lots.flatMap((lot) => lot.requests))]);
  const docs = await readDocFacts(root, read.facts, options.commands ?? []);
  return { ok: true, main: read.main, facts: { ...read.facts, autonomyLevel, stateFiles, wavesDoc, storyCounts: counts, docs }, sourceProblems: read.sourceProblems };
}

const DOC_FILES = ["README.md", "docs/bootstrap/README.md", ".factory/plan.yaml", "docs/bootstrap/04-user-needs.md", "docs/decisions/README.md", "docs/analyses/README.md", "docs/kernel/fx-commands.md"];
const DOC_FOLDERS = ["docs/decisions", "docs/analyses"];

/**
 * The documents of the working tree, the registry's names, the gate freshness of the stories of requests not yet built and
 * that of the architecture of requests not yet delivered.
 * The gate records are those of the working tree too: a record names the files it passed on, so an amendment that is not on
 * `main` yet is judged with the record written beside it.
 */
async function readDocFacts(root: string, facts: StatusFacts, commands: readonly string[]): Promise<DocFacts> {
  const files: Record<string, string> = {};
  const lists: Record<string, readonly string[]> = {};
  const add = async (path: string): Promise<void> => {
    const text = await nodeFs.readText(join(root, path));
    if (text !== undefined) files[path] = text;
  };
  for (const path of [WAVES, ...DOC_FILES]) await add(path);
  for (const folder of DOC_FOLDERS) {
    const entries = await nodeFs.list(join(root, folder));
    lists[folder] = entries;
    for (const name of entries) if (/^ADR-.*\.md$/.test(name)) await add(`${folder}/${name}`);
  }
  for (const id of Object.keys(facts.requests)) await add(`${REQUESTS}/${id}/request.md`);
  const records = parseLenient((await nodeFs.readText(join(root, GATES))) ?? "").records as GateRecord[];
  const gates: DocFacts["gates"][number][] = [];
  const plans: DocFacts["plans"][number][] = [];
  // The branch that an amendment leaves does not make a delivered request unfinished.
  const landed: StatusFacts = { ...facts, ahead: [] };
  for (const [id, request] of Object.entries(facts.requests)) {
    if (requestStatus(landed, id).state !== "merged" && (await nodeFs.readText(join(root, REQUESTS, id, "architecture.md"))) !== undefined) {
      plans.push({ request: id, status: await gateStatus(records, id, root, nodeFs) });
    }
    const state = requestStatus(facts, id).state;
    if (state !== "specified" && state !== "building") continue;
    for (const story of request.stories) {
      const target = `${id}/${story}`;
      gates.push({ story: target, state, status: await gateStatus(records, target, root, nodeFs) });
    }
  }
  return { files, lists, commands, gates, plans };
}
