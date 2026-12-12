/**
 * Mutation testing on the business logic declared in `.factory/project.yaml` (ADR-0014).
 * Never blocking: exits with 0 whatever the score, and with the tool's code only if the tool fails.
 */
import { spawnSync } from "node:child_process";
import { existsSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

const args = process.argv.slice(2);
const dryRun = args.length === 1 && args[0] === "--dry-run";
if (args.length > 0 && !dryRun) {
  process.stderr.write("usage: node scripts/mutation.ts [--dry-run]\n");
  process.exit(2);
}

const project = parse(readFileSync(join(root, ".factory", "project.yaml"), "utf8")) as ProjectFile;
const globs = mutateGlobs(project);
if (globs.every((glob) => globSync(glob, { cwd: root }).length === 0)) {
  process.stdout.write("No business logic files to mutate.\n");
  process.exit(0);
}
// Stryker's vitest runner runs only the tests that import a mutated file; a dry run checks them all.
// Components without business logic stay out of the sandbox: their tests do not bear on the mutated files.
function dryRunConfig(): { readonly dir: string; readonly file: string } {
  const base = JSON.parse(readFileSync(join(root, "stryker.config.json"), "utf8")) as { vitest?: object };
  const ignorePatterns = Object.values(project.components ?? {})
    .filter((component) => (component.business_logic ?? []).length === 0)
    .map((component) => component.path);
  const dir = mkdtempSync(join(tmpdir(), "fx-stryker-"));
  const file = join(dir, "stryker.dry-run.json");
  writeFileSync(file, JSON.stringify({ ...base, ignorePatterns, vitest: { ...base.vitest, related: false } }));
  return { dir, file };
}

const config = dryRun ? dryRunConfig() : undefined;
const stryker = spawnSync(
  join(root, "node_modules", ".bin", "stryker"),
  ["run", ...(config ? [config.file, "--dryRunOnly"] : []), "--mutate", globs.join(",")],
  { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
);
if (config) rmSync(config.dir, { recursive: true, force: true });
if (dryRun) {
  const passed = stryker.status === 0;
  process.stdout.write(`Mutation dry run: ${passed ? "passed" : "failed"}\n`);
  process.exit(passed ? 0 : 1);
}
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
