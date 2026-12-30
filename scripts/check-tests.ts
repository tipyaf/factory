/**
 * Runs before the test suite (TST-002, TST-003):
 * - a test file under a `src/` directory fails the run;
 * - a focused, skipped or placeholder test under `test/` fails the run;
 * - a time limit written on a test or a hook fails the run (ADR-0076).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { disabledTestLines, timeLimitLines } from "../packages/kernel/src/check/test-rules.ts";

const root = process.cwd();
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const SKIPPED_DIRS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

const problems: string[] = [];
for (const file of [...walk(join(root, "packages")), ...walk(join(root, "scripts"))]) {
  const rel = relative(root, file).split(sep).join("/");
  const parts = rel.split("/");
  if (TEST_FILE.test(rel) && parts.includes("src")) {
    problems.push(`tests must live under test/: ${rel}`);
    continue;
  }
  if (parts.includes("test") && !parts.includes("fixtures")) {
    const text = readFileSync(file, "utf8");
    const rows = text.split("\n");
    const reported = new Set<number>();
    for (const line of disabledTestLines(text, rel)) {
      // A call chained on the next line is reported with the line that opens it.
      if (line > 1 && /^\s*\./.test(rows[line - 1] ?? "")) reported.add(line - 1);
      reported.add(line);
    }
    for (const line of [...reported].sort((a, b) => a - b)) {
      problems.push(`focused or skipped test: ${rel}:${String(line)}`);
    }
    for (const line of timeLimitLines(text)) {
      problems.push(`time limit on a test or a hook: ${rel}:${String(line)}: a run is stopped for a named cause, never for its duration (ADR-0076)`);
    }
  }
}

for (const problem of problems) process.stderr.write(problem + "\n");
process.exit(problems.length === 0 ? 0 : 1);
