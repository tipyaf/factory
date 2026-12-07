import { basename, dirname, join } from "node:path";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { hasStep, type StepRecord } from "./steps.ts";

export interface StoryNames {
  /** `REQ-010`. */
  readonly request: string;
  /** `S-1`. */
  readonly story: string;
  readonly integrationBranch: string;
  readonly storyBranch: string;
  /** `<repo-parent>/<repo-name>.worktrees/REQ-010-S-1`. */
  readonly worktree: string;
}

/** Branch and worktree names of a story; `target` is a valid full story ID. */
export function storyNames(target: string, repoRoot: string): StoryNames {
  const [request = "", story = ""] = target.split("/");
  return {
    request,
    story,
    integrationBranch: `fx/${request}/integration`,
    storyBranch: `fx/${request}/${story}`,
    worktree: join(dirname(repoRoot), `${basename(repoRoot)}.worktrees`, `${request}-${story}`),
  };
}

export interface StartCheck {
  readonly target: string;
  /** True when the latest valid `specs` gate of the target passed. */
  readonly specsPassed: boolean;
  /** Full IDs of the stories the target depends on. */
  readonly dependsOn: readonly string[];
  readonly steps: readonly StepRecord[];
}

/** Why a story cannot start yet; empty when it can. Pure. */
export function startProblems(check: StartCheck): Problem[] {
  const problems: Problem[] = [];
  if (!check.specsPassed) problems.push(problem("GATE_NOT_PASSED", `${check.target} has no passing specs gate`, 1));
  for (const dependency of check.dependsOn) {
    if (!hasStep(check.steps, dependency, "landed")) {
      problems.push(problem("DEPENDENCY_NOT_LANDED", `${check.target} depends on ${dependency}, which has not landed`, 1));
    }
  }
  return problems;
}
