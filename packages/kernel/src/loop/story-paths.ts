import { maskSecrets, secretRules } from "../check/secrets.ts";
import { branchExists, git, gitFailure, gitOk } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { strayStoryCommits, strayStoryProblems, type JudgedCommit, type PathRights } from "../story/adopt.ts";
import { greenWritablePaths } from "../story/green.ts";
import { redWritableFiles } from "./red.ts";
import type { StoryContext } from "./story-context.ts";

/** The range of the commits up to `until` that neither the integration branch nor the local main branch has. */
export async function storyRange(context: StoryContext, until: string): Promise<string[]> {
  const { root, names, config } = context;
  const main = (await branchExists(root, config.mainBranch)) ? [`^refs/heads/${config.mainBranch}`] : [];
  return [until, `^refs/heads/${names.integrationBranch}`, ...main];
}

/** The paths a commit changes; for a merge, those that differ from the automatic merge. */
export async function pathsOf(context: StoryContext, commit: string): Promise<string[]> {
  const options = ["--format=", "--name-only", "--no-renames", "--remerge-diff", "--root", "--ignore-submodules=none", "-z"];
  const shown = await git(["log", "-1", ...options, commit], context.root);
  if (shown.code !== 0) throw new Error(`commit ${commit} of ${context.target} cannot be read: ${gitFailure(shown)}`);
  return shown.stdout.split("\0").filter((path) => path !== "");
}

/** A subject goes into problems and records, where a secret in it would refuse every later landing. */
export function maskedSubject(subject: string): string {
  const made = secretRules({ env: process.env, allowText: undefined, today: new Date().toISOString().slice(0, 10) });
  return "rules" in made ? maskSecrets(subject, made.rules).text : "";
}

/** The commits of the range, merges too, oldest first. */
export async function judgedCommits(context: StoryContext, range: readonly string[]): Promise<JudgedCommit[]> {
  const commits: JudgedCommit[] = [];
  for (const commit of (await gitOk(["rev-list", "--reverse", ...range], context.root)).split("\n").filter((sha) => sha !== "")) {
    const [parents = "", message = ""] = (await gitOk(["log", "-1", "--format=%P%x00%B", commit], context.root)).split("\0");
    const [subject = ""] = message.split("\n");
    commits.push({ commit, subject: maskedSubject(subject), parents: parents.split(" ").length, paths: await pathsOf(context, commit) });
  }
  return commits;
}

export function pathRights(context: StoryContext): PathRights {
  const { target, componentPath, predictedFiles } = context;
  return { target, componentPath, developer: greenWritablePaths(componentPath, predictedFiles), red: redWritableFiles(context) };
}

export function pathProblems(context: StoryContext, commits: readonly JudgedCommit[]): Problem[] {
  const rights = pathRights(context);
  return strayStoryProblems(strayStoryCommits(commits, rights), rights);
}

/** The path problems of the story branch; none without the branches. */
export async function branchPathProblems(context: StoryContext): Promise<Problem[]> {
  const { root, names } = context;
  if (!(await branchExists(root, names.storyBranch)) || !(await branchExists(root, names.integrationBranch))) return [];
  return pathProblems(context, await judgedCommits(context, await storyRange(context, `refs/heads/${names.storyBranch}`)));
}
