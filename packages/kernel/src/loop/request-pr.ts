import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { problem } from "../spec/common.ts";
import { git } from "../git/git.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep, readSteps } from "../state/steps.ts";
import { readRunRecords } from "../state/runs.ts";
import { readLoopConfig } from "../story/config.ts";
import { prBody, prDecision, type PrStory } from "../story/pr-body.ts";
import { requestStories } from "./amend.ts";
import { commitStateRecords, type StateCommitOutcome } from "./state-commit.ts";
import { stateOnlyCommit, type FileChange } from "../story/state-commit.ts";
import { runCommand } from "./story-tests.ts";

export type RequestPrOutcome =
  | { readonly ok: true; readonly url: string; readonly head: string; readonly already: boolean; readonly state?: StateCommitOutcome }
  | { readonly ok: false; readonly problems: readonly Problem[]; readonly output?: string };

async function readText(path: string): Promise<string> {
  return (await nodeFs.readText(path)) ?? "";
}

async function prStories(root: string, request: string, branch: string): Promise<PrStory[]> {
  const stories: PrStory[] = [];
  for (const { id } of await requestStories(root, request)) {
    const text = await readText(join(root, ".factory", "requests", request, "stories", `${id}.md`));
    const title = parseTitle(text);
    const target = `${request}/${id}`;
    const log = await git(["log", "--format=%h %s", "--fixed-strings", `--grep=land(${target})`, branch], root);
    const subject = `land(${target})`;
    const commit = log.stdout.split("\n").map((line) => line.split(" ")).find(([, ...words]) => words.join(" ") === subject)?.[0] ?? "";
    stories.push({ target, title, commit });
  }
  return stories;
}

function failed(code: string, output: string): RequestPrOutcome {
  return { ok: false, problems: [problem(code, output.trim(), 1)], output };
}

async function changesOf(root: string, commit: string): Promise<FileChange[]> {
  const raw = await git(["diff-tree", "-r", "--raw", "--no-renames", "--no-commit-id", "-z", commit], root);
  const fields = raw.stdout.split("\0");
  const changes: FileChange[] = [];
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [, , mode = "", , , status = ""] = /^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) (\w)/.exec(fields[at] ?? "") ?? [];
    const path = fields[at + 1] ?? "";
    const before = status === "A" ? undefined : await git(["show", `${commit}~1:${path}`], root);
    const after = status === "D" ? undefined : await git(["show", `${commit}:${path}`], root);
    changes.push({ path, status, mode, before: before?.stdout, after: after?.stdout });
  }
  return changes;
}

/** The commits whose content is the tested one: the tip, each state-only commit below it and the first commit that is not. */
async function sameHeads(root: string, head: string): Promise<Set<string>> {
  const heads = new Set([head]);
  let commit = head;
  for (;;) {
    const parents = (await git(["rev-list", "--parents", "-n", "1", commit], root)).stdout.trim().split(" ").slice(1);
    const [parent] = parents;
    if (parents.length !== 1 || parent === undefined || !stateOnlyCommit(await changesOf(root, commit))) return heads;
    heads.add(parent);
    commit = parent;
  }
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
  const push = await git(["push", "origin", `${branch}:refs/heads/${branch}`], root);
  if (push.code !== 0) return failed("PR_FAILED", push.stdout + push.stderr);
  const title = parseTitle(await readText(join(root, ".factory", "requests", request, "request.md")));
  const body = prBody({ request, title, stories: await prStories(root, request, branch), runs: (await readRunRecords(root)).filter((run) => run.target === request || run.target.startsWith(`${request}/`)), checks: decision.checks, steps: steps.filter((record) => record.target.startsWith(`${request}/`)) });
  const scratch = await mkdtemp(join(tmpdir(), "fx-pr-"));
  try {
    const file = join(scratch, "body.md");
    await writeFile(file, body);
    const gh = process.env["FX_GH_BIN"] ?? "gh";
    const created = await runCommand("sh", ["-c", 'exec "$0" "$@"', gh, "pr", "create", "--base", config.mainBranch, "--head", branch, "--title", `${request} ${title}`, "--body-file", file], root);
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
