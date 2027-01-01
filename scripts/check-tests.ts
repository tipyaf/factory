/**
 * Runs before the test suite (TST-002, TST-003):
 * - a test file under a `src/` directory fails the run;
 * - a focused, skipped or placeholder test under `test/` fails the run;
 * - a time limit written on a test or a hook fails the run (ADR-0076);
 * - a JavaScript or TypeScript file under `test/` that does not parse fails the run: nothing can be said of its tests.
 * A file with another extension is read without the parser, by rules that guess (`maskStrings`). Vitest runs none.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { disabledTestLines, runtimeSkipLines, timeLimitLines, type Literal } from "../packages/kernel/src/check/test-rules.ts";
import { testLiterals } from "./test-literals.ts";

const root = process.cwd();
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/i;
const SKIPPED_DIRS = new Set(["node_modules", ".git", "reports", ".stryker-tmp"]);

/**
 * The tests that skip themselves on purpose: the line, and how many times its file holds it. Each needs a file system
 * that some machines lack: the `clean` tests and one of the discarded files need one that takes a name that is not UTF-8
 * (APFS does not), the other one of the discarded files one that keeps two letter cases apart (APFS does not by default),
 * the context guard test one that reads another letter case as the same folder (most Linux ones do not). A new one is a change of this script, which the review reads.
 */
const KEPT_SKIPS: Readonly<Record<string, { readonly line: string; readonly times: number }>> = {
  "packages/kernel/test/integration/cli/clean.test.ts": { line: "if (name === undefined) return context.skip();", times: 1 },
  "packages/kernel/test/integration/cli/clean-checkout.test.ts": { line: "if (name === undefined) return context.skip();", times: 1 },
  "packages/kernel/test/integration/cli/clean-hidden.test.ts": { line: "if (named === undefined) return context.skip();", times: 2 },
  "packages/kernel/test/integration/story/discard-copy.test.ts": { line: "if (name === undefined) return context.skip();", times: 2 },
  "packages/kernel/test/integration/toolchain/context-guard-stop.test.ts": { line: 'if (!existsSync(join(dir, "PROJ"))) return context.skip();', times: 1 },
};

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
    let literals: readonly Literal[] | undefined;
    try {
      literals = testLiterals(text, rel);
    } catch (error) {
      // Its own line number also counts U+2028, U+2029 and a lone CR; every other line said here counts "\n" only.
      const index = (error as { readonly index?: unknown }).index;
      const at = typeof index === "number" ? `:${String(text.slice(0, index).split("\n").length)}` : "";
      problems.push(`cannot be parsed, so its tests cannot be checked: ${rel}${at}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const rows = text.split("\n");
    const reported = new Set<number>();
    const kept = KEPT_SKIPS[rel];
    let left = kept?.times ?? 0;
    for (const line of runtimeSkipLines(text, literals)) {
      if (left > 0 && rows[line - 1]?.trim() === kept?.line) left -= 1;
      else reported.add(line);
    }
    for (const line of disabledTestLines(text, rel, literals)) {
      // A call chained on the next line is reported with the line that opens it.
      if (line > 1 && /^\s*\./.test(rows[line - 1] ?? "")) reported.add(line - 1);
      reported.add(line);
    }
    for (const line of [...reported].sort((a, b) => a - b)) {
      problems.push(`focused or skipped test: ${rel}:${String(line)}`);
    }
    for (const line of timeLimitLines(text, literals)) {
      problems.push(`time limit on a test or a hook: ${rel}:${String(line)}: a run is stopped for a named cause, never for its duration (ADR-0076)`);
    }
  }
}

for (const problem of problems) process.stderr.write(problem + "\n");
process.exit(problems.length === 0 ? 0 : 1);
