/**
 * Mutation testing on the business logic declared in `.factory/project.yaml` (ADR-0014).
 * Never blocking: exits with 0 whatever the score, and with the tool's code only if the tool fails.
 */
import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

interface ProjectFile {
  readonly components?: Record<string, { readonly path: string; readonly business_logic?: readonly string[] }>;
}

interface MutationReport {
  readonly files: Record<string, { readonly mutants: readonly { readonly status: string }[] }>;
}

const root = process.cwd();
const REPORT = join(root, "reports", "mutation", "mutation.json");

function mutateGlobs(project: ProjectFile): string[] {
  const globs: string[] = [];
  for (const component of Object.values(project.components ?? {})) {
    for (const glob of component.business_logic ?? []) {
      const full = `${component.path}/${glob}`;
      globs.push(full.endsWith("**") ? `${full}/*.ts` : full);
    }
  }
  return globs;
}

function mutationScore(report: MutationReport): { score: number; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  for (const file of Object.values(report.files)) {
    for (const mutant of file.mutants) counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
  }
  const detected = (counts["Killed"] ?? 0) + (counts["Timeout"] ?? 0);
  const valid = detected + (counts["Survived"] ?? 0) + (counts["NoCoverage"] ?? 0);
  return { score: valid === 0 ? 100 : (detected / valid) * 100, counts };
}

const project = parse(readFileSync(join(root, ".factory", "project.yaml"), "utf8")) as ProjectFile;
const globs = mutateGlobs(project);
if (globs.every((glob) => globSync(glob, { cwd: root }).length === 0)) {
  process.stdout.write("No business logic files to mutate.\n");
  process.exit(0);
}
const stryker = spawnSync(join(root, "node_modules", ".bin", "stryker"), ["run", "--mutate", globs.join(",")], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit"],
});
if (stryker.status !== 0) process.exit(stryker.status ?? 2);

const { score, counts } = mutationScore(JSON.parse(readFileSync(REPORT, "utf8")) as MutationReport);
const detail = Object.entries(counts)
  .map(([status, count]) => `${status} ${String(count)}`)
  .join(", ");
process.stdout.write(`Mutation score: ${score.toFixed(2)}% (${detail})\n`);
