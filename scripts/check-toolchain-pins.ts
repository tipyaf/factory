/**
 * Runs before the test suite and in CI (REQ-042/S-2): computes whether the `typescript` pins of the root, the
 * `packages/*` manifests and `pnpm-lock.yaml` agree. Exit 0 when they do, 1 on a problem, 2 on wrong usage.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkToolchainPins, type PinManifest } from "../packages/kernel/src/check/toolchain-pins.ts";

const args = process.argv.slice(2);
if (args.length > 1) {
  process.stderr.write("usage: node scripts/check-toolchain-pins.ts [root]\n");
  process.exit(2);
}
const root = resolve(args[0] ?? process.cwd());

const manifests: PinManifest[] = [];
function addManifest(file: string, importer: string): void {
  const path = join(root, file);
  if (existsSync(path)) manifests.push({ file, importer, json: JSON.parse(readFileSync(path, "utf8")) as unknown });
}
addManifest("package.json", ".");
const packagesDir = join(root, "packages");
if (existsSync(packagesDir)) {
  for (const entry of readdirSync(packagesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) addManifest(`packages/${entry.name}/package.json`, `packages/${entry.name}`);
  }
}
const lockPath = join(root, "pnpm-lock.yaml");
const lock = existsSync(lockPath) ? readFileSync(lockPath, "utf8") : "";

const report = checkToolchainPins(manifests, lock);
for (const problem of report.problems) {
  process.stdout.write(`${problem.code}${problem.file === undefined ? "" : ` ${problem.file}`}: ${problem.message}\n`);
}
if (report.problems.length > 0) process.exit(1);
process.stdout.write(`Toolchain pins agree: typescript ${report.pin ?? ""}\n`);
