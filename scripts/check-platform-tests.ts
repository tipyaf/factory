/**
 * Runs before the test suite: the integration tests that need macOS must be told without a fault, so that no test file is
 * lost between the Linux job and the macOS job of CI. With `--list` it prints these files. See scripts/test-platform.ts.
 */
import { macosTests } from "./test-platform.ts";

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--list")) {
  process.stderr.write("usage: node scripts/check-platform-tests.ts [--list]\n");
  process.exit(2);
}
const { faults, tests } = macosTests(process.cwd(), "guard");
for (const fault of faults) process.stderr.write(`${fault}\n`);
if (faults.length === 0 && args.length > 0) process.stdout.write(tests.map((path) => `${path}\n`).join(""));
process.exitCode = faults.length === 0 ? 0 : 1;
