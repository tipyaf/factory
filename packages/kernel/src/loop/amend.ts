import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectLevel, recordGate } from "../cli/commands/gate.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { git, gitOk } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { checkProjectSpecs } from "../spec/check.ts";
import type { Problem } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import { appendRecord, type GateRecord } from "../state/records.ts";
import { amendedFiles, amendTargets, checkAmendInput, type AmendStory } from "../story/amend.ts";
import { readLoopConfig } from "../story/config.ts";
import { changedFiles } from "./worktree.ts";

export const AMENDMENTS_FILE = ".factory/state/amendments.jsonl";

export interface AmendInput {
  readonly root: string;
  /** Full story ID, for example `REQ-010/S-1`. */
  readonly target: string;
  readonly reason: string;
}

export interface AmendOutcome {
  readonly ok: boolean;
  readonly problems: readonly Problem[];
  readonly gates: readonly GateRecord[];
  readonly files: readonly string[];
  readonly regated: readonly string[];
}

async function requestStories(root: string, request: string): Promise<AmendStory[]> {
  const folder = join(root, ".factory", "requests", request, "stories");
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^S-[1-9]\d*\.md$/.test(name)).sort();
  const stories: AmendStory[] = [];
  for (const name of names) {
    const text = await readFile(join(folder, name), "utf8");
    const summary = checkStorySource({ fileName: name, requestFolder: request, text }).summary;
    stories.push({ id: name.replace(/\.md$/, ""), dependsOn: summary?.dependsOn.map((cited) => cited.id) ?? [] });
  }
  return stories;
}

/** Commits the amended files and the state records on the integration branch through a temporary index, leaving the main checkout alone. */
async function commitAmendment(root: string, request: string, target: string, mainBranch: string, files: readonly string[]): Promise<void> {
  const ref = `refs/heads/fx/${request}/integration`;
  const existing = await git(["rev-parse", "--verify", "--quiet", ref], root);
  const parent = existing.code === 0 ? existing.stdout.trim() : await gitOk(["rev-parse", mainBranch], root);
  const state = await readdir(join(root, ".factory", "state")).catch(() => []);
  const paths = [...files, ...state.filter((name) => name.endsWith(".jsonl")).map((name) => `.factory/state/${name}`)];
  const scratch = await mkdtemp(join(tmpdir(), "fx-index-"));
  try {
    const env = { GIT_INDEX_FILE: join(scratch, "index") };
    await gitOk(["read-tree", parent], root, env);
    for (const path of paths) {
      if (await nodeFs.readText(join(root, path)) === undefined) {
        await gitOk(["update-index", "--force-remove", "--", path], root, env);
        continue;
      }
      const blob = await gitOk(["hash-object", "-w", "--", path], root);
      await gitOk(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], root, env);
    }
    const tree = await gitOk(["write-tree"], root, env);
    const commit = await gitOk(["commit-tree", tree, "-p", parent, "-m", `spec(${target}): amend`], root);
    await gitOk(["update-ref", ref, commit, ...(existing.code === 0 ? [parent] : [])], root);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** `fx spec amend`: re-gates the target and its dependents, commits the amendment on the integration branch and records it (REQ-016/S-3). */
export async function amendSpec(input: AmendInput): Promise<AmendOutcome> {
  const { root, target, reason } = input;
  const [request = "", story = ""] = target.split("/");
  const files = amendedFiles(await changedFiles(root), request);
  const early = checkAmendInput(reason, files);
  if (early.length > 0) return { ok: false, problems: early, gates: [], files, regated: [] };

  const specs = await checkProjectSpecs(root, join(root, ".factory", "requests", request), nodeFs);
  const problems: Problem[] = [...specs.problems];
  const stories = await requestStories(root, request);
  const targets = amendTargets(stories, story).map((id) => `${request}/${id}`);
  const gates: GateRecord[] = [];
  for (const item of targets) {
    const outcome = await recordGate(root, "specs", item);
    if ("missing" in outcome) problems.push(problem("CHECKLIST_MISSING", `checklist not found: ${outcome.missing}`, 1));
    else gates.push(outcome.record);
  }
  if (problems.length > 0 || gates.length < targets.length || gates.some((record) => record.result !== "pass")) {
    return { ok: false, problems, gates, files, regated: targets };
  }

  const mainBranch = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "").mainBranch;
  await commitAmendment(root, request, target, mainBranch, files);
  const by = (await git(["config", "user.name"], root)).stdout.trim();
  const at = new Date().toISOString();
  await appendRecord(join(root, AMENDMENTS_FILE), { at, level: await projectLevel(root), target, by: by === "" ? "unknown" : by, reason: reason.trim(), files, regated: targets });
  return { ok: true, problems, gates, files, regated: targets };
}
