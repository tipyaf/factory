import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PROJECT_FILES, REQ } from "./story-repo.ts";

/** REQ-033/S-7: records and request folders written by hand into a `withStoryRepo` repository. */

export const GATES = ".factory/state/gates.jsonl";
export const STEPS = ".factory/state/steps.jsonl";
export const RUNS = ".factory/state/runs.jsonl";
export const OTHER = "REQ-011";
export const OTHER_FOLDER = `.factory/requests/${OTHER}`;
export const OTHER_REQUEST = `${OTHER_FOLDER}/request.md`;
export const OTHER_DOSSIER = `${OTHER_FOLDER}/dossier`;
export const DOSSIER_PATHS = ["domain.md", "decisions.md", "questions.md"].map((name) => `${OTHER_DOSSIER}/${name}`);
export const ANSWERS_PATH = `${OTHER_DOSSIER}/answers.md`;

let clock = 0;

/** A timestamp later than every one given before it. */
export function nextAt(): string {
  clock += 1;
  return new Date(Date.UTC(2026, 11, 19, 10, 0, clock)).toISOString();
}

export function gateLine(
  stage: string,
  target: string,
  result: "pass" | "fail",
  fingerprints: Readonly<Record<string, string>> = {},
): Record<string, unknown> {
  return { at: nextAt(), level: "L0", stage, target, result, problems: [], fingerprints, overridden: false };
}

export function stepLine(target: string, step: string, extra: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { at: nextAt(), level: "L0", target, step, ...extra };
}

export async function put(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

export async function text(root: string, path: string): Promise<string> {
  return readFile(join(root, path), "utf8");
}

/** Appends one raw line to a file, and returns its line number. */
export async function appendRaw(root: string, path: string, line: string): Promise<number> {
  const before = await readFile(join(root, path), "utf8").catch(() => "");
  await put(root, path, before + line + "\n");
  return (before + line).split("\n").length;
}

/** The `request.md` of REQ-011: REQ-010's with its ID changed. */
export const OTHER_REQUEST_TEXT = (PROJECT_FILES[`${REQ}/request.md`] ?? "").replace("id: REQ-010", `id: ${OTHER}`).replace("title: Arithmetic", "title: Geometry");

/** Adds REQ-011, made of a `request.md` and no story. */
export async function addOtherRequest(root: string): Promise<void> {
  await put(root, OTHER_REQUEST, OTHER_REQUEST_TEXT);
}

/** Adds REQ-011 with a dossier of three files (no `answers.md`). */
export async function addOtherDossier(root: string): Promise<void> {
  await addOtherRequest(root);
  for (const path of DOSSIER_PATHS) await put(root, path, `# ${path}\n\nSome text.\n`);
}
