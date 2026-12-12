import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface AmendStory {
  /** Story number ID, for example `S-2`. */
  readonly id: string;
  readonly dependsOn: readonly string[];
}

const BUILD_CHECKLIST = /\/checklists\/build-S-[^/]+\.yaml$/;
const MIN_REASON = 10;

function number(id: string): number {
  return Number(id.replace(/^S-/, ""));
}

/** The target, then every story whose `depends_on` reaches it directly or through other stories, in story number order (REQ-016/S-3). Pure. */
export function amendTargets(stories: readonly AmendStory[], target: string): string[] {
  const reached = new Set<string>([target]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const story of stories) {
      if (!reached.has(story.id) && story.dependsOn.some((id) => reached.has(id))) {
        reached.add(story.id);
        grew = true;
      }
    }
  }
  return [...reached].sort((a, b) => number(a) - number(b));
}

/** The amended files: the changed files under the request folder, `build` checklists left out. Pure. */
export function amendedFiles(changed: readonly string[], request: string): string[] {
  const prefix = `.factory/requests/${request}/`;
  return changed.filter((path) => path.startsWith(prefix) && !BUILD_CHECKLIST.test(path)).sort();
}

/** The problems of the amendment input: a reason of at least 10 characters once trimmed, and at least one amended file. Pure. */
export function checkAmendInput(reason: string, files: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  if (files.length === 0) problems.push(problem("AMEND_NOTHING", "no file under the request folder differs from HEAD", 1));
  if (reason.trim().length < MIN_REASON) problems.push(problem("AMEND_REASON", `the reason needs at least ${String(MIN_REASON)} characters`, 1));
  return problems;
}

export interface AmendDecision {
  readonly problems: readonly Problem[];
  readonly targets: readonly string[];
  readonly gates: readonly { readonly result: string }[];
}

/** True when no problem was found and every target's gate passed. */
export function amendAccepted(input: AmendDecision): boolean {
  return input.problems.length === 0 && input.gates.length >= input.targets.length && input.gates.every((gate) => gate.result === "pass");
}
