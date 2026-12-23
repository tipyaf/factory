import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { problem } from "../spec/common.ts";
import { git, gitOk } from "../git/git.ts";
import { diffInputs, findSecrets, secretProblems, type SecretInput, type SecretRules } from "../check/secrets.ts";
import { loadSecretRules } from "../state/secret-rules.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { readRunRecords } from "../state/runs.ts";
import { readLoopConfig } from "../story/config.ts";
import { prBody, prDecision, type PrStory } from "../story/pr-body.ts";
import { addedDependencies, type AddedResult } from "../check/added-dependencies.ts";
import { workflowProblems } from "../check/box-ci.ts";
import { requestStories } from "./amend.ts";
import { commitStateRecords, sameHeads, scannedDiff, type StateCommitOutcome } from "./state-commit.ts";
import { runCommand } from "./story-tests.ts";

const LOCKFILE = "pnpm-lock.yaml";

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
  if (decision.kind === "already") return { ok: true, url: decision.url, head, already: true };
  const compared = `refs/remotes/origin/${config.mainBranch}`;
  const fetched = await git(["fetch", "--no-tags", "origin", `+refs/heads/${config.mainBranch}:${compared}`], root);
  const diff = fetched.code === 0 ? await git(["diff", "-z", "--name-only", "--no-renames", compared, head, "--", ".github"], root) : fetched;
  if (diff.code !== 0) return { ok: false, problems: [problem("PR_WORKFLOWS", `cannot compare ${head} with ${compared}; needs the user`, 1)] };
  const workflows = workflowProblems(diff.stdout.split("\0").filter((path) => path !== ""), "PR_WORKFLOWS");
  if (workflows.length > 0) return { ok: false, problems: workflows };
  const dependencies = await branchDependencies(root, compared, head);
  if ("problem" in dependencies) return { ok: false, problems: [dependencies.problem] };
  const title = parseTitle(await readText(join(root, ".factory", "requests", request, "request.md")));
  const body = prBody({ request, title, stories: await prStories(root, request, head), runs: (await readRunRecords(root)).filter((run) => run.target === request || run.target.startsWith(`${request}/`)), checks: decision.checks, steps: steps.filter((record) => record.target.startsWith(`${request}/`)), dependencies: dependencies.added });
  const prTitle = `${request} ${title}`;
  const loaded = await loadSecretRules(root);
  if ("problems" in loaded) return { ok: false, problems: loaded.problems };
  const texts: SecretInput[] = [
    { name: "pull request title", file: false, line: 1, text: prTitle },
    { name: "pull request body", file: false, line: 1, text: body },
  ];
  const secrets = [...secretProblems(findSecrets(texts, loaded.rules)), ...(await historySecrets(root, compared, head, loaded.rules))];
  if (secrets.length > 0) return { ok: false, problems: secrets };
  const push = await git(["push", "origin", `${head}:refs/heads/${branch}`], root);
  if (push.code !== 0) return failed("PR_FAILED", push.stdout + push.stderr);
  const scratch = await mkdtemp(join(tmpdir(), "fx-pr-"));
  try {
    const file = join(scratch, "body.md");
    await writeFile(file, body);
    const gh = process.env["FX_GH_BIN"] ?? "gh";
    const created = await runCommand("sh", ["-c", 'exec "$0" "$@"', gh, "pr", "create", "--base", config.mainBranch, "--head", branch, "--title", prTitle, "--body-file", file], root);
    if (created.code !== 0) return failed("PR_FAILED", created.output);
    const url = created.output.split("\n").map((line) => line.trim()).filter((line) => line !== "").at(-1) ?? "";
    if (url === "") return failed("PR_FAILED", `${gh} printed no URL`);
    await appendStep(root, { at: clock(), level: config.level, target: request, step: "pr_opened", head, url });
    const state = await commitStateRecords(root, request, `state(${request}): pr opened at ${head.slice(0, 7)}`);
    return { ok: true, url, head, already: false, state };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function parseTitle(text: string): string {
  const parsed = parseSpecText(text);
  const title = parsed.ok ? parsed.file.frontMatter["title"] : undefined;
  return typeof title === "string" ? title : "";
}
