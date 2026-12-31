import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { problem } from "../spec/common.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { diffInputs, findSecrets, secretProblems, type SecretInput, type SecretRules } from "../check/secrets.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import type { StepRecord } from "../story/steps.ts";
import { readRunRecords } from "../state/runs.ts";
import { readLoopConfig } from "../story/config.ts";
import { listedPrs, mergedPr, openPrs, prBody, prDecision, type ListedPr, type OpenPrs, type PrStory } from "../story/pr-body.ts";
import { addedDependencies, type AddedResult } from "../check/added-dependencies.ts";
import { workflowProblems } from "../check/box-ci.ts";
import { requestStories } from "./amend.ts";
import { FETCH_ENV, fetchRetrying } from "./fetch.ts";
import { commitStateRecords, sameHeads, scannedDiff, type StateCommitOutcome } from "./state-commit.ts";
import { runCommand } from "./story-tests.ts";

const LOCKFILE = "pnpm-lock.yaml";
const LATE_MS = 10_000;
const POLL_MS = 1_000;

export type RequestPrOutcome =
  | { readonly ok: true; readonly url: string; readonly head: string; readonly already: boolean; readonly state?: StateCommitOutcome }
  | { readonly ok: false; readonly problems: readonly Problem[]; readonly output?: string };

async function readText(path: string): Promise<string> {
  return (await nodeFs.readText(path)) ?? "";
}

async function prStories(root: string, request: string, ref: string): Promise<PrStory[]> {
  const stories: PrStory[] = [];
  for (const { id } of await requestStories(root, request)) {
    const text = await readText(join(root, ".factory", "requests", request, "stories", `${id}.md`));
    const title = parseTitle(text);
    const target = `${request}/${id}`;
    const log = await git(["log", "--format=%h %s", "--fixed-strings", `--grep=land(${target})`, ref], root);
    const subject = `land(${target})`;
    const commit = log.stdout.split("\n").map((line) => line.split(" ")).find(([, ...words]) => words.join(" ") === subject)?.[0] ?? "";
    stories.push({ target, title, commit });
  }
  return stories;
}

function failed(code: string, output: string): RequestPrOutcome {
  return { ok: false, problems: [problem(code, output.trim(), 1)], output };
}

interface PrToPublish {
  readonly request: string;
  readonly level: string;
  readonly base: string;
  readonly branch: string;
  readonly head: string;
  readonly title: string;
  readonly body: string;
  readonly steps: readonly StepRecord[];
  readonly accepted: boolean;
  /** Whether a commit has the content of `head`, state commits aside. */
  readonly same: (other: string) => boolean;
}

/** The secrets in the added lines of each commit of `head` that `base` lacks, a merge against its first parent. */
async function historySecrets(root: string, base: string, head: string, rules: SecretRules): Promise<readonly Problem[]> {
  const listed = await git(["rev-list", "--reverse", "--parents", `${base}..${head}`], root);
  if (listed.code !== 0) return [problem("SECRET_SCAN_FAILED", `the commits to push could not be listed: git ended with code ${String(listed.code)}`, 1)];
  const problems: Problem[] = [];
  for (const row of listed.stdout.split("\n").filter((line) => line !== "")) {
    const [commit = "", parent] = row.split(" ");
    const made = await scannedDiff(root, [parent ?? (await gitOk(["hash-object", "-t", "tree", "/dev/null"], root)), commit]);
    if ("problems" in made) return made.problems;
    problems.push(...secretProblems(findSecrets(diffInputs(made.diff), rules)));
  }
  return problems;
}

/** The lockfile text at `ref`, `undefined` when it has none; `null` when git cannot tell. */
async function lockfileAt(root: string, ref: string): Promise<string | undefined | null> {
  const listed = await git(["ls-tree", "--name-only", ref, "--", LOCKFILE], root);
  if (listed.code !== 0) return null;
  if (listed.stdout.trim() === "") return undefined;
  const read = await git(["cat-file", "blob", `${ref}:${LOCKFILE}`], root);
  return read.code === 0 ? read.stdout : null;
}

async function branchDependencies(root: string, main: string, head: string): Promise<AddedResult> {
  const merged = await git(["merge-base", main, head], root);
  const before = merged.code === 0 ? await lockfileAt(root, merged.stdout.trim()) : null;
  const after = await lockfileAt(root, head);
  if (before === null || after === null) return { problem: problem("PR_LOCKFILE", `cannot read ${LOCKFILE} at the merge base of ${main} and ${head}`, 1) };
  return addedDependencies(before, after);
}

/** Pushes the request's integration branch and opens its pull request from the records (REQ-022/S-4). */
export async function openRequestPr(root: string, request: string, clock: () => string): Promise<RequestPrOutcome> {
  const config = readLoopConfig(await readText(join(root, ".factory", "project.yaml")));
  const branch = `fx/${request}/integration`;
  const head = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], root)).stdout.trim();
  const steps = await readSteps(root);
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const acceptance = (await gateStatus(records, request, root, nodeFs)).acceptance ?? null;
  const passed = await sameHeads(root, head);
  const decision = prDecision(request, head, steps, acceptance, (recorded) => passed.has(recorded));
  if (decision.kind === "refused") return { ok: false, problems: [decision.problem] };
  const compared = `refs/remotes/origin/${config.mainBranch}`;
  const fetched = await fetchRetrying(() => git(["fetch", "--no-tags", "origin", `+refs/heads/${config.mainBranch}:${compared}`], root, FETCH_ENV));
  const diff = fetched.code === 0 ? await git(["diff", "-z", "--name-only", "--no-renames", compared, head, "--", ".github"], root) : fetched;
  if (diff.code !== 0) return { ok: false, problems: [problem("PR_WORKFLOWS", `cannot compare ${head} with ${compared}; needs the user`, 1)] };
  const workflows = workflowProblems(diff.stdout.split("\0").filter((path) => path !== ""), "PR_WORKFLOWS");
  if (workflows.length > 0) return { ok: false, problems: workflows };
  const dependencies = await branchDependencies(root, compared, head);
  if ("problem" in dependencies) return { ok: false, problems: [dependencies.problem] };
  const title = parseTitle(await readText(join(root, ".factory", "requests", request, "request.md")));
  const body = prBody({ request, title, stories: await prStories(root, request, head), runs: (await readRunRecords(root)).filter((run) => run.target === request || run.target.startsWith(`${request}/`)), checks: decision.kind === "open" ? decision.checks : (steps.filter((record) => record.target === request && record.step === "request_checked").at(-1)?.checks ?? []), steps: steps.filter((record) => record.target.startsWith(`${request}/`)), dependencies: dependencies.added });
  const prTitle = `${request} ${title}`;
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return { ok: false, problems: loaded.problems };
  const texts: SecretInput[] = [
    { name: "pull request title", file: false, line: 1, text: prTitle },
    { name: "pull request body", file: false, line: 1, text: body },
  ];
  const secrets = [...secretProblems(findSecrets(texts, loaded.rules)), ...(await historySecrets(root, compared, head, loaded.rules))];
  if (secrets.length > 0) return { ok: false, problems: secrets };
  const checks = { request, level: config.level, base: config.mainBranch, branch, head, title: prTitle, body, steps, accepted: acceptance !== null, same: (other: string): boolean => passed.has(other) };
  return publishPr(root, checks, clock);
}

const GH_FIELDS = "number,url,state,headRefOid,isCrossRepository";

function runGh(root: string, args: readonly string[]): ReturnType<typeof runCommand> {
  return runCommand("sh", ["-c", 'exec "$0" "$@"', process.env["FX_GH_BIN"] ?? "gh", ...args], root);
}

async function listPrs(root: string, { branch, base }: PrToPublish): Promise<ListedPr[] | RequestPrOutcome> {
  const answer = await runGh(root, ["pr", "list", "--head", branch, "--base", base, "--state", "all", "--limit", "100", "--json", GH_FIELDS]);
  return (answer.code === 0 ? listedPrs(answer.output) : undefined) ?? failed("PR_FAILED", answer.output);
}

/** The open pull requests once the branch is pushed; GitHub can answer the old head for a while. */
async function pushedPrs(root: string, input: PrToPublish): Promise<OpenPrs | RequestPrOutcome> {
  const deadline = Date.now() + LATE_MS;
  for (;;) {
    const listed = await listPrs(root, input);
    if (!Array.isArray(listed)) return listed;
    const found = openPrs(listed, input.same);
    if (found.kind !== "other-head" || Date.now() >= deadline) return found;
    await sleep(POLL_MS);
  }
}

async function createPr(root: string, { branch, base, title, body }: PrToPublish): Promise<string | RequestPrOutcome> {
  const scratch = await mkdtemp(join(tmpdir(), "fx-pr-"));
  try {
    const file = join(scratch, "body.md");
    await writeFile(file, body);
    const created = await runGh(root, ["pr", "create", "--base", base, "--head", branch, "--title", title, "--body-file", file]);
    if (created.code !== 0) return failed("PR_FAILED", created.output);
    const url = created.output.split("\n").map((line) => line.trim()).filter((line) => line !== "").at(-1) ?? "";
    return url === "" ? failed("PR_FAILED", "gh pr create printed no URL") : url;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Pushes the branch, adopts or creates its pull request, then records it and pushes the record (REQ-074/S-8). */
async function publishPr(root: string, input: PrToPublish, clock: () => string): Promise<RequestPrOutcome> {
  const { request, branch, head, same } = input;
  const before = await listPrs(root, input);
  if (!Array.isArray(before)) return before;
  const merged = mergedPr(before, same);
  if (merged !== undefined) return { ok: true, url: merged, head, already: false };
  const notAccepted: RequestPrOutcome = { ok: false, problems: [problem("REQUEST_NOT_ACCEPTED", `${request} has no valid passing acceptance gate; run fx request check ${request}, which records it`, 1)] };
  if (!input.accepted && openPrs(before, same).kind === "none") return notAccepted;
  const push = await git(["push", "origin", `${head}:refs/heads/${branch}`], root);
  if (push.code !== 0) return failed("PR_FAILED", push.stdout + gitFailure(push));
  const found = await pushedPrs(root, input);
  if (!("kind" in found)) return found;
  if (found.kind === "other-head" || found.kind === "several") {
    return failed("PR_EXISTS", `${request} has open pull requests that cannot be adopted (${found.kind === "several" ? "more than one" : "at another head"}): ${found.urls.join(", ")}`);
  }
  if (found.kind === "none" && !input.accepted) return notAccepted;
  const url = found.kind === "adopt" ? found.url : await createPr(root, input);
  if (typeof url !== "string") return url;
  const recorded = found.kind === "adopt" && input.steps.some((record) => record.target === request && record.step === "pr_opened" && record.url === url && record.head !== undefined && same(record.head));
  if (!recorded) await appendStep(root, { at: clock(), level: input.level, target: request, step: "pr_opened", head, url });
  const state = await commitStateRecords(root, request, `state(${request}): pr opened at ${head.slice(0, 7)}`);
  const notPushed = (why: string, causes: readonly Problem[] = []): RequestPrOutcome => ({ ok: false, problems: [...causes, problem("PR_RECORD_NOT_PUSHED", `${url} is open, but its record was not pushed; ${why}`, 1)] });
  if ("problems" in state) return notPushed(`fix the cause, then run fx request pr ${request} again`, state.problems);
  const tip = (await git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], root)).stdout.trim();
  if (tip !== head) {
    // Another command may have moved the branch: only state commits on the checked head may follow it to origin.
    if (!(await sameHeads(root, tip)).has(head)) return notPushed(`${branch} moved since it was checked; run fx request check ${request}, then fx request pr ${request}`);
    const again = await git(["push", "origin", `${tip}:refs/heads/${branch}`], root);
    if (again.code !== 0) return notPushed(`run fx request pr ${request} again: ${gitFailure(again)}`);
  }
  return { ok: true, url, head, already: recorded, state };
}

function parseTitle(text: string): string {
  const parsed = parseSpecText(text);
  const title = parsed.ok ? parsed.file.frontMatter["title"] : undefined;
  return typeof title === "string" ? title : "";
}
