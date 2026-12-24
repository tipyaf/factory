/**
 * Refuses copied code that `.jscpd-baseline.json` does not hold, and an entry of that list that no longer matches (REQ-067):
 * jscpd itself accepts a stale entry in silence. The list is made again in a temporary folder and compared.
 * Run from the repository root: `node scripts/check-copies.ts`, or with `--update` to write the list again.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareCopies } from "./copies.ts";

const LIST = ".jscpd-baseline.json";
const program = join("node_modules", ".bin", "jscpd");

/** Runs jscpd with the settings of `.jscpd.json`; a scan of no file is a failure, never a pass. */
function jscpd(args: readonly string[]): { ok: boolean; output: string } {
  const child = spawnSync(program, ["--config", ".jscpd.json", "--no-colors", "--fail-on-empty", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: child.status === 0, output: `${child.stdout}${child.stderr}${child.error === undefined ? "" : child.error.message}` };
}

const folder = mkdtempSync(join(tmpdir(), "fx-copies-"));
try {
  const fresh = join(folder, "list.json");
  const made = jscpd(["--baseline", fresh, "--update-baseline", "--reporters", "silent"]);
  if (!made.ok || !existsSync(fresh)) {
    console.error(`jscpd failed:\n${made.output}`);
    process.exitCode = 2;
  } else if (process.argv.includes("--update")) {
    copyFileSync(fresh, LIST);
    console.log(`${LIST} written again`);
  } else {
    const result = compareCopies(existsSync(LIST) ? readFileSync(LIST, "utf8") : undefined, readFileSync(fresh, "utf8"));
    if ("problem" in result) {
      console.error(`${LIST}: ${result.problem}`);
      process.exitCode = 1;
    } else {
      if (result.added.length > 0) {
        console.error(jscpd(["--baseline", LIST, "--new-only", "--reporters", "console-full"]).output);
        console.error(`${String(result.added.length)} copies are not in ${LIST}: share the code. See docs/kernel/code-quality.md to accept one.`);
      }
      if (result.stale.length > 0) {
        console.error(`${String(result.stale.length)} entries of ${LIST} match nothing any more: node scripts/check-copies.ts --update (${result.stale.join(", ")})`);
      }
      if (result.added.length + result.stale.length > 0) process.exitCode = 1;
      else console.log(`copied code: ${String(result.known)} known entries, none new`);
    }
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
