import { readdir, readFile } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import { problem } from "./common.ts";
import { isDirectory, readProjectComponents } from "./project.ts";
import type { Problem } from "./read.ts";
import { checkRequestSpecs } from "./references.ts";
import { checkRuleSource } from "./rules.ts";

export interface SpecReport {
  /** Every problem, with `path` relative to the root and `/` separators, sorted by path then line. */
  readonly problems: readonly Problem[];
  /** Number of files read. */
  readonly files: number;
}

async function readText(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").then(
    (text) => text,
    () => undefined,
  );
}

async function listNames(dir: string, keep: (name: string) => Promise<boolean> | boolean): Promise<string[]> {
  const names = await readdir(dir).catch(() => []);
  const kept: string[] = [];
  for (const name of names.sort()) if (await keep(name)) kept.push(name);
  return kept;
}

function byPathThenLine(a: Problem, b: Problem): number {
  const left = a.path ?? "";
  const right = b.path ?? "";
  if (left !== right) return left < right ? -1 : 1;
  return a.line - b.line;
}

/**
 * Checks the project file, every rule, and the given request folder, or every folder under
 * `.factory/requests/` when none is given. `root` is the directory holding `.factory/`.
 */
export async function checkProjectSpecs(root: string, requestFolder?: string): Promise<SpecReport> {
  const factory = join(root, ".factory");
  const shown = (path: string): string => relative(root, path).split(sep).join("/");
  const problems: Problem[] = [];
  let files = 0;
  const missing = (path: string): void => {
    problems.push({ ...problem("FILE_MISSING", "file not found", 1), path: shown(path) });
  };

  const projectPath = join(factory, "project.yaml");
  const projectText = await readText(projectPath);
  let componentIds = new Set<string>();
  if (projectText === undefined) missing(projectPath);
  else {
    files++;
    const components = readProjectComponents(projectText);
    componentIds = new Set(components.ids);
    problems.push(...components.problems.map((item) => ({ ...item, path: shown(projectPath) })));
  }

  const rulesDir = join(factory, "rules");
  const ruleIds = new Set<string>();
  for (const name of await listNames(rulesDir, (entry) => entry.endsWith(".md"))) {
    const path = join(rulesDir, name);
    files++;
    const result = checkRuleSource({ fileName: name, text: (await readText(path)) ?? "" });
    if (result.id !== undefined) ruleIds.add(result.id);
    problems.push(...result.problems.map((item) => ({ ...item, path: shown(path) })));
  }

  const requestsDir = join(factory, "requests");
  const folders =
    requestFolder === undefined
      ? (await listNames(requestsDir, (entry) => isDirectory(join(requestsDir, entry)))).map((entry) => join(requestsDir, entry))
      : [requestFolder];
  for (const folder of folders) {
    const requestPath = join(folder, "request.md");
    const requestText = await readText(requestPath);
    if (requestText === undefined) {
      missing(requestPath);
      continue;
    }
    const storiesDir = join(folder, "stories");
    const stories = [];
    for (const name of await listNames(storiesDir, (entry) => entry.endsWith(".md"))) {
      stories.push({ fileName: name, text: (await readText(join(storiesDir, name))) ?? "" });
    }
    files += 1 + stories.length;
    const found = checkRequestSpecs({ folder: basename(folder), requestText, stories, ruleIds, componentIds });
    problems.push(...found.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));
  }

  return { problems: problems.sort(byPathThenLine), files };
}
