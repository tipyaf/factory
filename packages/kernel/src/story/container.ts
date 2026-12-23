import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { toolProblem, type ToolFacts } from "./sandbox.ts";

export const PODMAN = "/usr/bin/podman";

export interface PathFacts {
  readonly path: string;
  readonly real: string | null;
}

export interface ContainerFacts {
  readonly platform: string;
  readonly podman: ToolFacts | null;
  /** The real path of the main checkout. */
  readonly checkout: string;
  readonly workdir: PathFacts;
}

/** Why a container run cannot start on this machine or in this folder. Pure. */
export function containerProblems(facts: ContainerFacts): Problem[] {
  if (facts.platform !== "linux") return [problem("CONTAINER_PLATFORM", `the platform is ${facts.platform}; a container run needs Linux`, 1)];
  const problems: Problem[] = [];
  const podman = toolProblem(PODMAN, facts.podman);
  if (podman !== null) problems.push(problem("CONTAINER_PODMAN", podman, 1));
  const { path, real } = facts.workdir;
  if (path === facts.checkout || real === facts.checkout) {
    problems.push(problem("CONTAINER_WORKDIR", `${path} is the main checkout; a container run works in a worktree`, 1));
  } else if (path !== real) {
    problems.push(problem("CONTAINER_WORKDIR", `${path} is not its own real path (a link, or missing)`, 1));
  }
  return problems;
}
