/**
 * Mutation testing on the business logic declared in `.factory/project.yaml` (ADR-0014).
 * Never blocking: exits with 0 whatever the score, and with the tool's code only if the tool fails.
 */
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { EQUIVALENT_FILE, readEquivalents, scoreMutants, type MutationReport } from "../packages/kernel/src/measure/mutation.ts";

interface ProjectFile {
  readonly components?: Record<string, { readonly path: string; readonly business_logic?: readonly string[] }>;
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

const equivalentPath = join(root, EQUIVALENT_FILE);
const read = existsSync(equivalentPath) ? readEquivalents(readFileSync(equivalentPath, "utf8")) : { entries: [], problems: [] };
const { score, counts, equivalents, problems } = scoreMutants(JSON.parse(readFileSync(REPORT, "utf8")) as MutationReport, read.entries);
const detail = Object.entries(counts)
  .map(([status, count]) => `${status} ${String(count)}`)
  .join(", ");
process.stdout.write(`Mutation score: ${score.toFixed(2)}% (${detail}), ${String(equivalents)} equivalent\n`);
for (const found of [...read.problems.map((p) => ({ ...p, path: EQUIVALENT_FILE })), ...problems]) {
  process.stdout.write(`warning: ${found.path ?? ""}:${String(found.line)} ${found.code} ${found.message}\n`);
}
