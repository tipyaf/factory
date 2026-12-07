/**
 * Runs before the test suite (TST-002, TST-003):
 * - a test file under a `src/` directory fails the run;
 * - a focused, skipped or placeholder test under `test/` fails the run.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = process.cwd();
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const DISABLED_TEST = /\b(?:it|test|describe|suite)\.(?:only|skip|todo|skipIf|runIf)\b|\b(?:xit|xdescribe|fit|fdescribe)\(/;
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
for (const file of walk(join(root, "packages"))) {
  const rel = relative(root, file).split(sep).join("/");
  const parts = rel.split("/");
  if (TEST_FILE.test(rel) && parts.includes("src")) {
    problems.push(`tests must live under test/: ${rel}`);
    continue;
  }
  if (parts.includes("test") && !parts.includes("fixtures")) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (DISABLED_TEST.test(line)) problems.push(`focused or skipped test: ${rel}:${String(index + 1)}`);
      });
  }
}

for (const problem of problems) process.stderr.write(problem + "\n");
process.exit(problems.length === 0 ? 0 : 1);
