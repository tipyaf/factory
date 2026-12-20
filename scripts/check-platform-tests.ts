/**
 * Runs before the test suite: the macOS list of integration tests (scripts/macos-integration-tests.txt) must be right,
 * so that no test file is lost between the Linux job and the macOS job of CI. See scripts/test-platform.ts.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { integrationTestFiles, platformProblems, readMacosList, wrapperNames } from "./test-platform.ts";

const root = process.cwd();

// The texts of the .ts files of every test/support folder of a package, keyed by repository-relative path.
function supportModules(): Record<string, string> {
  const modules: Record<string, string> = {};
  const packages = existsSync(join(root, "packages")) ? readdirSync(join(root, "packages")) : [];
  for (const pkg of packages) {
    const dir = join("packages", pkg, "test", "support");
    if (!existsSync(join(root, dir))) continue;
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) continue;
      const rel = `packages/${pkg}/test/support/${entry.name}`;
      modules[rel] = readFileSync(join(root, rel), "utf8");
    }
  }
  return modules;
}

const problems = platformProblems(
  integrationTestFiles(root),
  readMacosList(root),
  (file) => readFileSync(join(root, file), "utf8"),
  wrapperNames(supportModules()),
);
for (const problem of problems) process.stderr.write(problem + "\n");
process.exit(problems.length === 0 ? 0 : 1);
