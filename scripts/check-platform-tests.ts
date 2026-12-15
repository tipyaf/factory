/**
 * Runs before the test suite: the macOS list of integration tests (scripts/macos-integration-tests.txt) must be right,
 * so that no test file is lost between the Linux job and the macOS job of CI. See scripts/test-platform.ts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { integrationTestFiles, platformProblems, readMacosList } from "./test-platform.ts";

const root = process.cwd();
const problems = platformProblems(integrationTestFiles(root), readMacosList(root), (file) =>
  readFileSync(join(root, file), "utf8"),
);
for (const problem of problems) process.stderr.write(problem + "\n");
process.exit(problems.length === 0 ? 0 : 1);
