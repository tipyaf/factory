/**
 * The lint of a story: ESLint on the changed files, then the copied code (REQ-067). `pnpm lint` looks at all files, and runs
 * before a merge: a type changed in one file can make a line of another file wrong.
 * Run from the repository root: `node scripts/lint-changed.ts <file> ...`.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { lintTargets } from "./lint-files.ts";

function run(command: string, args: readonly string[]): void {
  const child = spawnSync(command, args, { stdio: "inherit" });
  if (child.status !== 0) process.exitCode = 1;
}

const eslint = join("node_modules", ".bin", "eslint");
const targets = lintTargets(process.argv.slice(2));
// The two workers of `pnpm lint`: one process alone goes past the default heap of Node on a machine of 10 GiB.
if (targets === "all") run(eslint, [".", "--max-warnings", "0", "--concurrency", "2"]);
else {
  const files = targets.filter((path) => existsSync(path));
  // An accepted finding of a file that is not looked at is not a stale one.
  if (files.length > 0) run(eslint, ["--max-warnings", "0", "--no-warn-ignored", "--pass-on-unpruned-suppressions", "--", ...files]);
  else console.log("no changed file to lint");
}
run(process.execPath, [join("scripts", "check-copies.ts")]);
