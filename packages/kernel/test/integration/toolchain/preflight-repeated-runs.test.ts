/** The 3 runs of each changed test file: how many go side by side, the host tests last, and the output of each. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { MACOS_SUMMARY, preflight, preflightRepo, removePreflightRepos, stepLine, type Files, type PreflightRepo } from "../../support/preflight-repo.ts";

afterEach(removePreflightRepos);

interface Interval {
  readonly file: string;
  readonly start: number;
  readonly end: number;
}

/** The intervals that the runs wrote in `marks`. */
function intervals(marks: string): Interval[] {
  return readdirSync(marks).map((name) => JSON.parse(readFileSync(join(marks, name), "utf8")) as Interval);
}

/** The most runs under way at one moment. */
function mostAtOnce(runs: readonly Interval[]): number {
  return Math.max(0, ...runs.map(({ start }) => runs.filter((other) => other.start <= start && start < other.end).length));
}

/** A test file that stays under way 1 s between two printed lines, then writes its interval; its run `failing` fails. */
function timedTest(marks: string, file: string, failing = 0): string {
  return [
    'import { randomUUID } from "node:crypto";',
    'import { readdirSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    'import { setTimeout as sleep } from "node:timers/promises";',
    'import { expect, it } from "vitest";',
    `const marks = ${JSON.stringify(marks)};`,
    `const file = ${JSON.stringify(file)};`,
    'const prefix = file.replaceAll("/", "_") + "-";',
    'it("stays under way", async () => {',
    "  const id = randomUUID();",
    "  const start = Date.now();",
    '  const before = readdirSync(marks).filter((name) => name.startsWith(prefix)).length;',
    '  console.log(["first", file, id].join(" "));',
    "  await sleep(1000);",
    '  console.log(["second", file, id].join(" "));',
    "  writeFileSync(join(marks, prefix + id), JSON.stringify({ file, start, end: Date.now() }));",
    `  expect(before + 1).not.toBe(${String(failing)});`,
    "}, 0);",
    "",
  ].join("\n");
}

/**
 * A test file whose run passes only when a second run starts within 20 s, and never more than one other is under way.
 * The 20 s are a time that the criterion asserts (REQ-082/S-1/AC-3), which ADR-0076 keeps: runs made one after the other
 * fail here. The `0` takes away the 5 s limit that Vitest sets by itself in the fixture, which has no config.
 */
function pairedTest(marks: string): string {
  return [
    'import { randomUUID } from "node:crypto";',
    'import { readdirSync, rmSync, writeFileSync } from "node:fs";',
    'import { join } from "node:path";',
    'import { setTimeout as sleep } from "node:timers/promises";',
    'import { expect, it } from "vitest";',
    `const marks = ${JSON.stringify(marks)};`,
    "const count = (kind) => readdirSync(marks).filter((name) => name.startsWith(kind)).length;",
    'it("runs beside one other", async () => {',
    "  const id = randomUUID();",
    '  const running = join(marks, "running-" + id);',
    '  writeFileSync(join(marks, "started-" + id), "");',
    '  writeFileSync(running, "");',
    "  try {",
    "    const limit = Date.now() + 20_000;",
    '    while (count("started-") < 2 && Date.now() < limit) await sleep(50);',
    '    expect(count("started-")).toBeGreaterThanOrEqual(2);',
    "    let most = 0;",
    "    const stay = Date.now() + 2000;",
    "    while (Date.now() < stay) {",
    '      most = Math.max(most, count("running-"));',
    "      await sleep(50);",
    "    }",
    "    expect(most).toBeLessThanOrEqual(2);",
    "  } finally {",
    "    rmSync(running);",
    "  }",
    "}, 0);",
    "",
  ].join("\n");
}

/** Puts a `pnpm` in `bin` that runs nothing: a run of Vitest stays under way 1.5 s and writes its interval. Gives the PATH. */
function fakePnpm(bin: string, marks: string): string {
  const program = [
    `#!${process.execPath}`,
    'const { writeFileSync } = require("node:fs");',
    'const { join } = require("node:path");',
    "const args = process.argv.slice(2);",
    `process.stdout.write(${JSON.stringify(MACOS_SUMMARY)});`,
    'if (args[0] === "exec" && args[1] === "vitest") {',
    "  const start = Date.now();",
    `  const mark = join(${JSON.stringify(marks)}, String(process.pid));`,
    "  setTimeout(() => writeFileSync(mark, JSON.stringify({ file: args.at(-1), start, end: Date.now() })), 1500);",
    "}",
    "",
  ].join("\n");
  writeFileSync(join(bin, "pnpm"), program, { mode: 0o755 });
  return `${bin}${delimiter}${process.env["PATH"] ?? ""}`;
}

/** A repository whose checks pass and whose branch adds the test files, which name the folder of marks. */
function repoWithTests(files: (marks: string) => Files): PreflightRepo {
  return preflightRepo({}, {}, files);
}

describe("the repeated runs of the preflight", () => {
  it("REQ-082/S-1/AC-3 runs one file beside itself, never more than VITEST_MAX_WORKERS at one time", async () => {
    const { clone } = repoWithTests((marks) => ({ "test/pair.test.ts": pairedTest(marks) }));
    const result = await preflight(clone, "2");
    expect(stepLine(result.stdout, "flaky")).toBe("step flaky pass 1 files, 3 runs each");
    expect(result.code).toBe(0);
  });

  it("REQ-082/S-1/AC-3 never runs more than 8 at one time, whatever VITEST_MAX_WORKERS asks", async () => {
    const files = ["test/a.test.ts", "test/b.test.ts", "test/c.test.ts", "test/d.test.ts"];
    const { clone, marks, bin } = repoWithTests(() => Object.fromEntries(files.map((file) => [file, "// never run\n"])));
    const result = await preflight(clone, "20", { PATH: fakePnpm(bin, marks) });
    expect(stepLine(result.stdout, "flaky")).toBe("step flaky pass 4 files, 3 runs each");
    const runs = intervals(marks);
    expect(runs).toHaveLength(12);
    expect(mostAtOnce(runs)).toBe(8);
  });

  it("REQ-082/S-1/AC-4 runs a host test after every other run has ended, one run at a time", async () => {
    const host = "test/integration/host/a.test.ts";
    const others = ["test/integration/story/b.test.ts", "test/integration/story/c.test.ts"];
    const { clone, marks } = repoWithTests((folder) => Object.fromEntries([host, ...others].map((file) => [file, timedTest(folder, file)])));
    const result = await preflight(clone, "4");
    expect(stepLine(result.stdout, "flaky")).toBe("step flaky pass 3 files, 3 runs each");
    const runs = intervals(marks);
    const hostRuns = runs.filter(({ file }) => file === host);
    const otherRuns = runs.filter(({ file }) => file !== host);
    expect(hostRuns).toHaveLength(3);
    expect(otherRuns).toHaveLength(6);
    expect(Math.min(...hostRuns.map(({ start }) => start))).toBeGreaterThanOrEqual(Math.max(...otherRuns.map(({ end }) => end)));
    expect(mostAtOnce(hostRuns)).toBe(1);
  });

  it("REQ-082/S-1/AC-5 runs one at a time without VITEST_MAX_WORKERS, each output whole under its name, and no run again", async () => {
    const [passing, failing] = ["test/one.test.ts", "test/two.test.ts"];
    const { clone, marks } = repoWithTests((folder) => ({
      // Under a coding agent, Vitest picks a reporter that hides the printed lines of a passing run.
      "vitest.config.ts": 'export default { test: { reporters: ["default"] } };\n',
      [passing]: timedTest(folder, passing),
      [failing]: timedTest(folder, failing, 2),
    }));
    const result = await preflight(clone);
    const runs = intervals(marks);
    expect(runs).toHaveLength(6);
    expect(mostAtOnce(runs)).toBe(1);

    // Vitest writes colour codes before a printed line, even into a pipe.
    const [before = "", ...outputs] = stripVTControlCharacters(result.stderr).split(/^(?=preflight: flaky )/m);
    const printed = (text: string): string[] => text.split("\n").filter((line) => /^(first|second) \S+ [0-9a-f-]{36}$/.test(line));
    expect(printed(before)).toEqual([]);
    const heads = outputs.map((output) => output.split("\n")[0] ?? "");
    expect([...heads].sort()).toEqual([
      `preflight: flaky ${passing} run 1 exit 0`,
      `preflight: flaky ${passing} run 2 exit 0`,
      `preflight: flaky ${passing} run 3 exit 0`,
      `preflight: flaky ${failing} run 1 exit 0`,
      `preflight: flaky ${failing} run 2 exit 1`,
      `preflight: flaky ${failing} run 3 exit 0`,
    ]);
    for (const [index, output] of outputs.entries()) {
      const file = heads[index]?.split(" ")[2] ?? "";
      const lines = printed(output);
      const id = lines[0]?.split(" ")[2] ?? "";
      expect(lines).toEqual([`first ${file} ${id}`, `second ${file} ${id}`]);
    }

    const step = stepLine(result.stdout, "flaky") ?? "";
    expect(step.startsWith("step flaky fail")).toBe(true);
    expect(step).toContain(failing);
    expect(step).toContain("failed run 2");
    expect(step).not.toContain(passing);
    expect(result.code).toBe(1);
  });

  it("REQ-082/S-1/AC-5 runs one at a time when VITEST_MAX_WORKERS is not a whole number of 1 or more", async () => {
    const file = "test/a.test.ts";
    for (const workers of ["0", "2.5", "50%"]) {
      const { clone, marks, bin } = repoWithTests(() => ({ [file]: "// never run\n" }));
      const result = await preflight(clone, workers, { PATH: fakePnpm(bin, marks) });
      const runs = intervals(marks);
      expect(runs).toHaveLength(3);
      expect(mostAtOnce(runs)).toBe(1);
      const heads = result.stderr.split("\n").filter((line) => line.startsWith("preflight: flaky "));
      expect(heads).toEqual([1, 2, 3].map((attempt) => `preflight: flaky ${file} run ${String(attempt)} exit 0`));
    }
  });
});
