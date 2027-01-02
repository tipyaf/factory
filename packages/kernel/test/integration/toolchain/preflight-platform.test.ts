/** REQ-095/S-2: which changed tests the preflight repeats, by the platform it runs on. */
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { preflight, preflightRepo, removePreflightRepos, SCOPE_TABLE, stepLine, type Files, type PreflightRepo } from "../../support/preflight-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

afterEach(removePreflightRepos);

const FOLDER = "packages/demo/test/integration/";
// Built by a join, so that this file does not hold a sign of the table of this repository.
const SPLIT = ["runIf(process", "platform"].join(".");
const SIGNS = `platform_tests:\n  only: [mac-tool]\n  helpers: [openMac]\n  split: ["${SPLIT}"]\n`;

/** An integration test that leaves a mark `<name>-<id>` at each run; `head` is its first line. */
function marking(marks: string, name: string, head: string): Files {
  const text = [
    head,
    'import { randomUUID } from "node:crypto";',
    'import { writeFileSync } from "node:fs";',
    'import { it } from "vitest";',
    // The path is data on a line of its own: a value put inside the code of the test is a CodeQL alert.
    `const mark = ${JSON.stringify(join(marks, `${name}-`))};`,
    'it("runs", () => { writeFileSync(mark + randomUUID(), ""); });',
    "",
  ].join("\n");
  return { [`${FOLDER}${name}.test.ts`]: text };
}

/** A repository whose branch changes `plain.test.ts`, without a sign, and the tests of `others`: their names and first lines. */
function repoWith(signs: string, others: Files): PreflightRepo {
  return preflightRepo(
    {},
    {
      ".factory/check-scope.yaml": `${SCOPE_TABLE}${signs}`,
      "vitest.integration.config.ts": 'export default { test: { include: ["packages/*/test/integration/**/*.test.ts"] } };\n',
    },
    (marks) => Object.assign({}, marking(marks, "plain", ""), ...Object.entries(others).map(([name, head]) => marking(marks, name, head))) as Files,
  );
}

/** Runs the preflight, and it alone, as if on `platform`. */
function preflightOn(repo: PreflightRepo, platform: "linux" | "darwin"): Promise<RunResult> {
  const file = join(repo.bin, `${platform}.mjs`);
  writeFileSync(file, `if (process.argv[1]?.endsWith("/scripts/preflight.ts")) Object.defineProperty(process, "platform", { value: "${platform}" });\n`);
  return preflight(repo.clone, "", { NODE_OPTIONS: `--import=${file}` });
}

const ran = (repo: PreflightRepo, name: string): number => readdirSync(repo.marks).filter((mark) => mark.startsWith(`${name}-`)).length;

describe("REQ-095/S-2 the step flaky follows the computation", () => {
  it("REQ-095/S-2/AC-5 off macOS repeats no test that needs macOS; on macOS, and without signs, repeats each", async () => {
    const signed = repoWith(SIGNS, { mac: "// mac-tool" });
    const unsigned = repoWith("", { mac: "// mac-tool" });
    const [linux, noSigns] = await Promise.all([preflightOn(signed, "linux"), preflightOn(unsigned, "linux")]);
    expect(stepLine(linux.stdout, "flaky")).toBe("step flaky pass 1 files, 3 runs each");
    expect([ran(signed, "plain"), ran(signed, "mac")]).toEqual([3, 0]);
    expect(stepLine(noSigns.stdout, "flaky")).toBe("step flaky pass 2 files, 3 runs each");

    const macos = await preflightOn(signed, "darwin");
    expect(stepLine(macos.stdout, "flaky")).toBe("step flaky pass 2 files, 3 runs each");
    expect(ran(signed, "mac")).toBe(3);
  });

  it("REQ-095/S-2/AC-5 off macOS fails on a line without a reason and on signs that find nothing, and says the fault", async () => {
    // The first repository has a sign that is found, so its only fault is the line.
    const wrong = repoWith(SIGNS, { mac: "// mac-tool", wrong: "// needs-macos (fails on Linux):" });
    const nothing = repoWith(SIGNS, {});
    const [refused, empty] = await Promise.all([preflightOn(wrong, "linux"), preflightOn(nothing, "linux")]);
    expect(stepLine(refused.stdout, "flaky")).toMatch(/^step flaky fail\b/);
    expect(refused.stdout + refused.stderr).toMatch(/wrong\.test\.ts.*\breason\b/);
    expect(stepLine(empty.stdout, "flaky")).toMatch(/^step flaky fail\b/);
    expect(empty.stdout + empty.stderr).toContain("find nothing");
  });

  it("REQ-095/S-2/AC-5 off macOS fails on signs that are written but not valid, says the fault and repeats no test that needs macOS", async () => {
    // Both tables are on `main` already, so the step `scope` does not refuse them.
    const wrongKey = repoWith("platform_tests:\n  only: [mac-tool]\n  helper: [openMac]\n", { mac: "// mac-tool" });
    const oldForm = repoWith("platform_tests: scripts/tests.txt\n", { mac: "// mac-tool" });
    const [key, form] = await Promise.all([preflightOn(wrongKey, "linux"), preflightOn(oldForm, "linux")]);
    expect(stepLine(key.stdout, "flaky")).toMatch(/^step flaky fail\b/);
    expect(key.stdout + key.stderr).toContain("unknown key `helper`");
    expect(stepLine(form.stdout, "flaky")).toMatch(/^step flaky fail\b/);
    expect(form.stdout + form.stderr).toContain("`platform_tests` must be a mapping");
    expect([key.code, form.code]).toEqual([1, 1]);
    expect([ran(wrongKey, "mac"), ran(oldForm, "mac")]).toEqual([0, 0]);
  });
});
