import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { put } from "./schedule-state.ts";
import { AGENT_FILES, REQUEST, REQUEST_TEXT, WRITTEN_REQUEST, type SpecRepo } from "./spec-write-repo.ts";
import { git, jsonLines, PROJECT_FILES, REQ, STEPS, STORY, type FakeRun } from "./story-repo.ts";

/** REQ-076/S-3: the stand-in agents of a refused specs stage, on the repository of `withSpecRepo`. */

const PROJECT = ".factory/project.yaml";
const SECURITY_CHECKLIST = "docs/security.md";

export const S1 = STORY;
export const S2 = `${REQ}/stories/S-2.md`;
export const SECURITY_LINE = "No security item: it changes one page only.";
export const NO_PROBE_LINE = "No probe: it changes one page only.";

/** The spec writer's first run: the six files, with `request.md` as `request`. */
export function writer(request = WRITTEN_REQUEST): FakeRun {
  return { write: { ...AGENT_FILES, [REQUEST]: request } };
}

/** The text of the story `path` with `sentence` added to its Behaviour: still a valid story. */
export function reworded(path: string, sentence: string): string {
  return (AGENT_FILES[path] ?? "").replace("## Acceptance criteria\n", `${sentence}\n## Acceptance criteria\n`);
}

/** A correction run that adds `sentence` to the story `path`, whatever the mode of the file. */
export function rewords(path: string, sentence: string): FakeRun {
  return { write: { [path]: reworded(path, sentence) }, force: true };
}

/** A verifier run that judges `items`, and refuses `refused` with `reason`. */
export function judges(items: readonly string[], refused?: string, reason = "it is not enough"): FakeRun {
  const lines = items.flatMap((id) => (id === refused ? [`  - id: ${id}`, "    verdict: refuse", `    reason: ${reason}`] : [`  - id: ${id}`, "    verdict: pass"]));
  return { write: { ".fx/verdict.yaml": ["format: 1", "items:", ...lines, ""].join("\n") } };
}

export const STORY_ITEMS = ["behaviour-described", "ac-verifiable"];
export const REQUEST_ITEMS = ["need-described", "scope-covered"];
export const LINE_ITEMS = ["security-line-true", "probe-line-true"];

/** Lists `specs` in `gates.verify`, with `extra` lines after it, and commits. */
export async function verifySpecs(root: string, extra = ""): Promise<void> {
  await put(root, PROJECT, `${PROJECT_FILES[PROJECT] ?? ""}gates:\n  verify: [specs]\n${extra}`);
  await git(["add", PROJECT], root);
  await git(["commit", "-q", "-m", "verify specs"], root);
}

/** Makes REQ-010 a W3 bug of a component with no screen, whose gate asks for the two lines of `Notes`. */
export async function asCheckedBug(repo: SpecRepo): Promise<void> {
  const project = (PROJECT_FILES[PROJECT] ?? "").replace("    path: packages/kernel\n", "    path: packages/kernel\n    has_screens: false\n");
  await put(repo.root, PROJECT, `${project}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\ngates:\n  verify: [specs]\n`);
  await put(repo.root, SECURITY_CHECKLIST, "| Id | Requirement |\n|---|---|\n| SEC-001 | No secret |\n| SEC-150 | The gate |\n");
  await put(repo.root, ".factory/plan.yaml", 'format: 1\nlots:\n  - id: "3.1"\n    wave: W3\n    requests: []\n    summary: "Small bugs"\n');
  await git(["add", PROJECT, SECURITY_CHECKLIST, ".factory/plan.yaml"], repo.root);
  await git(["commit", "-q", "-m", "configure"], repo.root);
  await writeFile(join(repo.root, REQUEST), checkedBug(REQUEST_TEXT));
}

/** The text `request` of REQ-010 as a W3 bug, with `lines` in `Notes` when there are some. */
export function checkedBug(request: string, ...lines: readonly string[]): string {
  const bug = request.replace("type: feature", "type: bug").replace("wave: W0", "wave: W3");
  return lines.length === 0 ? bug : `${bug}\n## Notes\n${lines.join("\n")}\n`;
}

/** The records of `steps.jsonl` with this name, oldest first. */
export async function stepsNamed(root: string, step: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === step);
}
