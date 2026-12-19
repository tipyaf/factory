import { basename, join, relative, sep } from "node:path";
import { problem } from "./common.ts";
import type { SpecFs } from "./fs.ts";
import { checkArchitecture, checkPlanAgainstBreakdown } from "./architecture.ts";
import { checkBreakdown } from "./breakdown.ts";
import { checkDossier } from "./dossier.ts";
import { readComponentPathMap, readComponentPaths, readDecisionsPath, readProjectComponents } from "./project.ts";
import { checkPlaybook } from "./playbook.ts";
import type { Problem } from "./read.ts";
import { checkRequestSpecs } from "./references.ts";
import { checkRuleSource } from "./rules.ts";

const DOSSIER_FILES: ReadonlySet<string> = new Set(["domain.md", "decisions.md", "questions.md", "answers.md"]);

export interface SpecReport {
  /** Every problem, with `path` relative to the root and `/` separators, sorted by path then line. */
  readonly problems: readonly Problem[];
  /** Number of files read. */
  readonly files: number;
}

async function listNames(fs: SpecFs, dir: string, keep: (name: string) => Promise<boolean> | boolean): Promise<string[]> {
  const kept: string[] = [];
  for (const name of [...(await fs.list(dir))].sort()) if (await keep(name)) kept.push(name);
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
export async function checkProjectSpecs(root: string, requestFolder: string | undefined, fs: SpecFs): Promise<SpecReport> {
  const factory = join(root, ".factory");
  const shown = (path: string): string => relative(root, path).split(sep).join("/");
  const problems: Problem[] = [];
  let files = 0;
  const missing = (path: string): void => {
    problems.push({ ...problem("FILE_MISSING", "file not found", 1), path: shown(path) });
  };

  const projectPath = join(factory, "project.yaml");
  const projectText = await fs.readText(projectPath);
  let componentIds = new Set<string>();
  let componentPaths: readonly string[] = [];
  let componentPathMap = new Map<string, string>();
  let decisionsPath = readDecisionsPath("");
  if (projectText === undefined) missing(projectPath);
  else {
    files++;
    const components = readProjectComponents(projectText);
    componentIds = new Set(components.ids);
    componentPaths = readComponentPaths(projectText);
    componentPathMap = readComponentPathMap(projectText);
    decisionsPath = readDecisionsPath(projectText);
    problems.push(...components.problems.map((item) => ({ ...item, path: shown(projectPath) })));
  }

  const rulesDir = join(factory, "rules");
  const ruleIds = new Set<string>();
  for (const name of await listNames(fs, rulesDir, (entry) => entry.endsWith(".md"))) {
    const path = join(rulesDir, name);
    files++;
    const result = checkRuleSource({ fileName: name, text: (await fs.readText(path)) ?? "" });
    if (result.id !== undefined) ruleIds.add(result.id);
    problems.push(...result.problems.map((item) => ({ ...item, path: shown(path) })));
  }

  if (requestFolder === undefined) {
    for (const componentPath of componentPaths) {
      const playbooksDir = join(root, componentPath, "playbooks");
      for (const name of await listNames(fs, playbooksDir, (entry) => entry.endsWith(".md"))) {
        const path = join(playbooksDir, name);
        files++;
        const found = checkPlaybook({ fileName: name, text: (await fs.readText(path)) ?? "" });
        problems.push(...found.map((item) => ({ ...item, path: shown(path) })));
      }
    }
  }

  const adrIds = new Set<string>();
  for (const name of await fs.list(join(root, decisionsPath))) {
    const id = /^(ADR-\d{4})/.exec(name)?.[1];
    if (id !== undefined && name.endsWith(".md")) adrIds.add(id);
  }

  const requestsDir = join(factory, "requests");
  const folders =
    requestFolder === undefined
      ? (await listNames(fs, requestsDir, (entry) => fs.isDirectory(join(requestsDir, entry)))).map((entry) => join(requestsDir, entry))
      : [requestFolder];
  for (const folder of folders) {
    const requestPath = join(folder, "request.md");
    const requestText = await fs.readText(requestPath);
    if (requestText === undefined) {
      missing(requestPath);
      continue;
    }
    const storiesDir = join(folder, "stories");
    const stories = [];
    for (const name of await listNames(fs, storiesDir, (entry) => entry.endsWith(".md"))) {
      stories.push({ fileName: name, text: (await fs.readText(join(storiesDir, name))) ?? "" });
    }
    files += 1 + stories.length;
    const planPath = join(folder, "architecture.md");
    const planText = await fs.readText(planPath);
    const found = checkRequestSpecs({ folder: basename(folder), requestText, stories, ruleIds, componentIds, ...(planText === undefined ? {} : { planText }) });
    problems.push(...found.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));

    const breakdownText = await fs.readText(join(folder, "breakdown.md"));
    if (breakdownText !== undefined) {
      files++;
      const listed = checkBreakdown({ folder: basename(folder), text: breakdownText, requestText, componentIds });
      problems.push(...listed.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));
      if (planText !== undefined) {
        const compared = checkPlanAgainstBreakdown(planText, breakdownText);
        problems.push(...compared.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));
      }
    }

    const dossierDir = join(folder, "dossier");
    if (await fs.isDirectory(dossierDir)) {
      const listed = [...(await fs.list(dossierDir))].sort();
      const texts: Partial<Record<"domain.md" | "decisions.md" | "questions.md" | "answers.md", string>> = {};
      for (const name of ["domain.md", "decisions.md", "questions.md", "answers.md"] as const) {
        const text = listed.includes(name) ? await fs.readText(join(dossierDir, name)) : undefined;
        if (text === undefined) continue;
        texts[name] = text;
        files++;
      }
      const names = listed.filter((name) => !DOSSIER_FILES.has(name) || Object.hasOwn(texts, name));
      const designed = checkDossier({ request: basename(folder), names, texts, ruleIds });
      problems.push(...designed.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));
    }

    const adrDir = join(folder, "adr");
    const proposals = [];
    for (const name of await listNames(fs, adrDir, (entry) => entry.endsWith(".md"))) {
      proposals.push({ fileName: name, text: (await fs.readText(join(adrDir, name))) ?? "" });
    }
    if (planText === undefined && proposals.length === 0) continue;
    files += (planText === undefined ? 0 : 1) + proposals.length;
    const planned = checkArchitecture({
      folder: basename(folder),
      planText,
      proposals,
      ruleIds,
      componentPaths: componentPathMap,
      adrIds,
    });
    problems.push(...planned.map((item) => ({ ...item, path: shown(join(folder, item.path ?? "")) })));
  }

  return { problems: problems.sort(byPathThenLine), files };
}
