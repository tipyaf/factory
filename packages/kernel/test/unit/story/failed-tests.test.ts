import { describe, expect, it } from "vitest";
import { findSecrets, type SecretRules } from "../../../src/check/secrets.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { failedTestNames } from "../../../src/story/failed-tests.ts";
import { testRunRefused } from "../../../src/story/green.ts";
import type { TestFileResult } from "../../../src/story/red.ts";
import { testRunProblems, type RunnerRun } from "../../../src/story/test-run.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";

/**
 * `failedTestNames({ results, problems, impacted }, rules)` gives one text per name, in the order of the results, then
 * "and N more" past ten. `problems` are the very values that `testRunRefused` and `testRunProblems` return.
 */
const RULES: SecretRules = { known: [], allowed: new Set<string>() };
const HIDDEN = "[not shown: it holds a secret]";

const A = "packages/kernel/test/unit/a.test.ts";
const B = "packages/kernel/test/unit/b.test.ts";
const C = "packages/kernel/test/unit/c.test.ts";
const D = "packages/kernel/test/unit/d.test.ts";
const PASSED = { title: "a good one", status: "passed" };
const PASSED_A: TestFileResult = { file: A, tests: [PASSED] };

const START = GITHUB_SECRET.slice(0, 20);
const END = GITHUB_SECRET.slice(20);

function names(results: readonly TestFileResult[], problems: readonly Problem[] = [], impacted = true): readonly string[] {
  return failedTestNames({ results, problems, impacted }, RULES);
}

function failing(file: string, title: string): TestFileResult {
  return { file, tests: [{ title, status: "failed" }] };
}

/** The problems of a run of these files, of which only A has a result, by a command that ended with `code`. */
function problemsOf(files: readonly string[], code: number, output: string): Problem[] {
  const run: RunnerRun = { name: "integration", code, output, files: [A] };
  return testRunProblems({ files, results: [PASSED_A], runs: [run], impacted: false });
}

describe("REQ-095/S-4 the names of the tests that failed", () => {
  it("REQ-095/S-4/AC-1 names each failure by its file, with its title or the first line of its message, short and on one line", () => {
    const firstLine = "/home/ada/project/src/a.ts ".padEnd(400, "y");
    const longTitle = "halves\n\u001b[31mred\u001b[0m \u202e".padEnd(400, "x");
    const lines = names(
      [
        { file: A, tests: [PASSED, { title: "the guard passes on the repository", status: "failed" }] },
        { file: B, loadError: `${firstLine}\nsecond line`, tests: [] },
        { file: C, fileError: "Error: teardown broke\n    at c.test.ts:3", tests: [PASSED] },
        failing(D, longTitle),
      ],
      [testRunRefused("integration", "SANDBOX: no")],
    );

    expect(lines).toHaveLength(4);
    const [failed = "", load = "", reported = "", long = ""] = lines;
    expect(failed).toBe(`${A} "the guard passes on the repository"`);

    expect(load.startsWith(B)).toBe(true);
    // 300 characters in all: the name of the file, a blank, then the rest of the first line.
    expect(load).toMatch(/[\s"]a\.ts y{295}(?!y)/);
    for (const hidden of ["/home", "project", "second line"]) expect(load).not.toContain(hidden);

    expect(reported.startsWith(C)).toBe(true);
    expect(reported).toContain("Error: teardown broke");
    expect(reported).not.toContain("at c.test.ts:3");

    expect(long.startsWith(`${D} "halves`)).toBe(true);
    expect(long.slice(long.indexOf('"') + 1, -1)).toHaveLength(300);
    expect(long).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(long).not.toContain("[31m");

    // A relative path is shown whole, whatever its folders are called; only an absolute one keeps just its file name.
    const relative = ["test/__tests__/unit/a.test.ts", "test/unit/__tests__/story/deep/b.test.ts", "test/c++/unit/deep/c.test.ts", "test/d$/unit/deep/d.test.ts"];
    const paths = [...relative, "/home/ada/project/test/e.test.ts"];
    expect.soft(names(paths.map((file) => failing(file, "halves")))).toEqual([...relative, "e.test.ts"].map((file) => `${file} "halves"`));

    // The first row that still has a text once it is shown.
    for (const unseen of ["\u001b[31m", "\u200b"]) {
      const [row = ""] = names([{ file: A, loadError: `${unseen}\nError: boom\u001b[39m\nat a.ts`, tests: [] }]);
      expect.soft(row, JSON.stringify(unseen)).toContain("Error: boom");
      expect.soft(row, JSON.stringify(unseen)).not.toContain("at a.ts");
    }
  });

  it("REQ-095/S-4/AC-1 names ten of 17 failed tests and says that 7 more failed", () => {
    const titles = Array.from({ length: 17 }, (_, index) => `case ${String(index + 1)}`);
    const lines = names([{ file: A, tests: titles.map((title) => ({ title, status: "failed" })) }]);
    expect(lines).toEqual([...titles.slice(0, 10).map((title) => `${A} "${title}"`), "and 7 more"]);
  });

  it("REQ-095/S-4/AC-1 names all of ten failed tests and says nothing of more", () => {
    const tests = Array.from({ length: 10 }, (_, index) => ({ title: `case ${String(index + 1)}`, status: "failed" }));
    expect(names([{ file: A, tests }])).toEqual(tests.map(({ title }) => `${A} "${title}"`));
  });
});

describe("REQ-095/S-4 a text that holds a secret", () => {
  /** Nothing that is given holds a half of the token. */
  function expectNoHalf(lines: readonly string[]): void {
    for (const half of [START, END]) expect(lines.join("\n")).not.toContain(half);
  }

  it("REQ-095/S-4/AC-3 canary: a title or a message that holds a token, cut or whole, is hidden beside its file", () => {
    const found = (text: string): number => findSecrets([{ name: "text", file: false, line: 1, text }], RULES).length;
    expect([GITHUB_SECRET, START, END].map(found)).toEqual([1, 0, 0]);

    const cut = `${START}\u200b${END}`;
    const held: Record<string, readonly string[]> = {
      "an escape sequence": names([failing(B, `halves ${START}\u001b[0m${END}`)]),
      "a zero-width space": names([failing(B, `halves ${cut}`)]),
      "a blank": names([failing(B, `halves ${START} ${END}`)]),
      "the 300th character": names([failing(B, `${"x ".repeat(140)}${GITHUB_SECRET}`)]),
      "the message of a file that could not load": names([{ file: B, loadError: `Error: ${START}\n${END}`, tests: [] }]),
      "the message of a file reported as failed": names([{ file: B, fileError: `Error: ${cut}`, tests: [PASSED] }]),
      "the title of a skipped story test": names([{ file: B, tests: [PASSED, { title: `halves ${cut}`, status: "skipped" }] }], [], false),
    };
    for (const [name, lines] of Object.entries(held)) {
      expect(lines, name).toHaveLength(1);
      expect(lines[0]?.startsWith(B), name).toBe(true);
      expect(lines[0], name).toContain(HIDDEN);
      expectNoHalf(lines);
    }
  });

  it("REQ-095/S-4/AC-3 canary: a path that holds a token is hidden, and the failed test keeps its title", () => {
    const path = `packages/kernel/test/unit/${GITHUB_SECRET}.test.ts`;
    const failed = names([failing(path, "halves")]);
    expect(failed).toEqual([`${HIDDEN} "halves"`]);

    const noResult = names([PASSED_A], problemsOf([A, path], 0, ""), false);
    expect(noResult).toHaveLength(1);
    expect(noResult[0]).toContain(HIDDEN);
    expectNoHalf(noResult);
  });

  it("REQ-095/S-4/AC-3 canary: a refused command gives no part of a token of its output, nor one of its name", () => {
    const quoted = testRunRefused("integration", `${"x ".repeat(990)}${GITHUB_SECRET}`);
    // The problem cuts the output inside the token, where no scan finds it any more.
    expect(quoted.message).toContain(START);
    expect(quoted.message).not.toContain(GITHUB_SECRET);
    const first = names([PASSED_A], [quoted]);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/\bintegration\b.*\b126\b/);
    expectNoHalf(first);

    const second = names([PASSED_A], [testRunRefused(GITHUB_SECRET, "SANDBOX: no")]);
    expect(second).toHaveLength(1);
    expect(second[0]).toContain(HIDDEN);
    expectNoHalf(second);
  });
});

describe("REQ-095/S-4 a check refused without a failed test", () => {
  it("REQ-095/S-4/AC-5 names a skipped story test with its status, and a file without any test", () => {
    const lines = names([{ file: A, tests: [{ title: "halves", status: "skipped" }, PASSED] }, { file: B, tests: [] }], [], false);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`${A} "halves"`);
    expect(lines[0]).toContain("skipped");
    expect(lines[1]?.startsWith(B)).toBe(true);
    expect(lines[1]).toContain("no passed test");
    expect(lines.join("\n")).not.toContain(PASSED.title);
  });

  it("REQ-095/S-4/AC-5 names an impacted file whose tests are all skipped, and a todo test, not a skipped one beside a passed one", () => {
    const lines = names([
      { file: A, tests: [{ title: "halves", status: "skipped" }, { title: "doubles", status: "skipped" }] },
      { file: B, tests: [PASSED, { title: "needs a disk", status: "skipped" }, { title: "squares", status: "todo" }] },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.startsWith(A)).toBe(true);
    expect(lines[0]).toContain("no passed test");
    expect(lines[1]).toContain(`${B} "squares"`);
    expect(lines[1]?.replace('"squares"', "")).toContain("todo");
    for (const title of [PASSED.title, "needs a disk"]) expect(lines.join("\n")).not.toContain(title);
  });

  it("REQ-095/S-4/AC-6 names the refused command with its exit code, and nothing of its output", () => {
    const lines = names([PASSED_A], [testRunRefused("integration", "SANDBOX: no\nsee the log: it ended")]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/\bintegration\b.*\b126\b/);
    for (const text of ["SANDBOX", "see the log", "it ended"]) expect(lines[0]).not.toContain(text);
  });

  it("REQ-095/S-4/AC-6 names the file without a result and the command that ended badly, and nothing of its output", () => {
    const problems = problemsOf([A, B], 3, "\nError: late rejection\nat cache.ts\n");
    expect(problems.map((item) => item.code)).toEqual(["TEST_RUN_FAILED", "TEST_FILE_NO_RESULT"]);
    const lines = names([PASSED_A], problems, false);
    expect(lines).toHaveLength(2);
    expect(lines.some((line) => /\bintegration\b.*\b3\b/.test(line))).toBe(true);
    expect(lines.some((line) => line.includes(B))).toBe(true);
    for (const text of ["late rejection", "cache.ts"]) expect(lines.join("\n")).not.toContain(text);

    // Neither a long path nor one that holds a secret takes the command and its exit code away.
    const long = `packages/kernel/test/unit/${"long-folder-name/".repeat(11)}a.test.ts`;
    for (const [file, shown] of [[long, long], [`packages/kernel/test/${GITHUB_SECRET}.test.ts`, HIDDEN]] as const) {
      const run: RunnerRun = { name: "integration", code: 7, output: "late rejection", files: undefined };
      const text = names([], testRunProblems({ files: [file], results: [], runs: [run], impacted: true })).join("\n");
      expect.soft(text).toContain(shown);
      expect.soft(text).toMatch(/\bintegration\b.*\b7\b/);
      for (const hidden of ["late rejection", START, END]) expect.soft(text).not.toContain(hidden);
    }
  });

  it("REQ-095/S-4/AC-6 gives nothing for a run without any failure or problem", () => {
    expect(names([PASSED_A])).toEqual([]);
    expect(names([PASSED_A], [], false)).toEqual([]);
  });
});
