/** What the preflight says of the commit and of the files at its end, and of the slow test files. */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkBlock, git, MACOS_SUMMARY, preflight, preflightRepo, removePreflightRepos, stepLine, type Files } from "../../support/preflight-repo.ts";

const mac = process.platform === "darwin";
const CHANGE = (): Files => ({ "main.txt": "changed on the branch\n" });

afterEach(removePreflightRepos);

/** A `lint` script, as a file: pnpm prints the command of a script, which must not name the files it changes. */
function lintScript(...lines: readonly string[]): Files {
  return { "test/lint.mjs": ['import { execFileSync } from "node:child_process";', 'import { writeFileSync } from "node:fs";', ...lines, ""].join("\n") };
}

const LINT: Files = { lint: "node test/lint.mjs" };
const EDIT = 'writeFileSync("main.txt", "changed by lint\\n");';
const NEW_FILE = 'writeFileSync("made-by-lint.txt", "new\\n");';
const COMMIT = 'execFileSync("git", ["commit", "-q", "-a", "-m", "a commit of lint"]);';
/** After it `git status` exits 128, while `git rev-parse` still works. */
const BREAK_STATUS = 'execFileSync("git", ["config", "status.showUntrackedFiles", "broken"]);';

/** Puts a `shellcheck` in `bin` that commits while it checks. No later step starts a program. Gives the PATH. */
function committingShellcheck(bin: string): string {
  const program = ["#!/bin/sh", '[ "$1" = "--version" ] && exit 0', "echo changed > main.txt", "exec git commit -q -a -m 'a commit of shellcheck'", ""].join("\n");
  writeFileSync(join(bin, "shellcheck"), program, { mode: 0o755 });
  return `${bin}${delimiter}${process.env["PATH"] ?? ""}`;
}

describe("the state at the end of the preflight", () => {
  it("REQ-082/S-1/AC-1 fails the clean step on a commit made during the run, and the checker refuses the block", async () => {
    const { clone } = preflightRepo(LINT, lintScript(EDIT, COMMIT), CHANGE);
    const start = git(["rev-parse", "HEAD"], clone);
    const result = await preflight(clone);
    const end = git(["rev-parse", "HEAD"], clone);
    expect(end).not.toBe(start);
    expect(result.code).toBe(1);
    expect(stepLine(result.stdout, "clean")).toBe(`step clean fail HEAD moved during the run: ${start.slice(0, 12)} to ${end.slice(0, 12)}`);
    expect(result.stdout.split("\n")).toContain(`head ${start}`);

    const refused = checkBlock(clone, result.stdout, start);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain("step clean failed");
  });

  it("REQ-082/S-1/AC-1 reads HEAD again after the last step that starts a program", async () => {
    const { clone, bin } = preflightRepo({}, {}, () => ({ ...CHANGE(), "test/run.sh": "#!/bin/sh\n" }));
    const start = git(["rev-parse", "HEAD"], clone);
    const result = await preflight(clone, "", { PATH: committingShellcheck(bin) });
    const end = git(["rev-parse", "HEAD"], clone);
    expect(end).not.toBe(start);
    expect(stepLine(result.stdout, "shellcheck")).toBe("step shellcheck pass 1 files");
    expect(stepLine(result.stdout, "clean")).toBe(`step clean fail HEAD moved during the run: ${start.slice(0, 12)} to ${end.slice(0, 12)}`);
    expect(result.code).toBe(1);
  });

  it("REQ-082/S-1/AC-2 fails the clean step on files written during the run, and writes their paths on stderr", async () => {
    const { clone } = preflightRepo(LINT, lintScript(EDIT, NEW_FILE), CHANGE);
    const result = await preflight(clone);
    expect(result.code).toBe(1);
    expect(stepLine(result.stdout, "clean")).toBe("step clean fail uncommitted changes at the end of the run: 2 paths");
    expect(result.stderr).toContain("main.txt");
    expect(result.stderr).toContain("made-by-lint.txt");
  });

  it("REQ-082/S-1/AC-2 says each thing that is true when the tree was dirty, then HEAD and the files moved", async () => {
    const { clone } = preflightRepo(LINT, lintScript(EDIT, COMMIT, NEW_FILE), CHANGE);
    writeFileSync(join(clone, "note.txt"), "draft\n");
    const start = git(["rev-parse", "HEAD"], clone);
    const result = await preflight(clone);
    const end = git(["rev-parse", "HEAD"], clone);
    expect(result.code).toBe(1);
    const parts = [
      "uncommitted changes: 1 paths",
      `HEAD moved during the run: ${start.slice(0, 12)} to ${end.slice(0, 12)}`,
      "uncommitted changes at the end of the run: 2 paths",
    ];
    expect(stepLine(result.stdout, "clean")).toBe(`step clean fail ${parts.join("; ")}`);
  });

  it("REQ-082/S-1/AC-2 fails the clean step when git cannot read the state at the end of the run", async () => {
    const { clone } = preflightRepo(LINT, lintScript(EDIT, NEW_FILE, BREAK_STATUS), CHANGE);
    const result = await preflight(clone);
    expect(spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: clone }).status).toBe(128);
    expect(stepLine(result.stdout, "lint")?.startsWith("step lint pass")).toBe(true);
    expect(stepLine(result.stdout, "clean")).toMatch(/^step clean fail ./);
    expect(result.code).toBe(1);
  });
});

/** A test line as Vitest prints it, with its colours. */
function testLine(file: string, title: string, ms: number): string {
  return ` \u001b[32m✓\u001b[39m ${file}\u001b[2m > \u001b[22ma suite\u001b[2m > \u001b[22m${title}\u001b[33m ${String(ms)}\u001b[2mms\u001b[22m\u001b[39m\n`;
}

/** A script that prints `text` and exits with `status`. */
function printer(text: string, status = 0): string {
  return `process.stdout.write(${JSON.stringify(text)});\nprocess.exitCode = ${String(status)};\n`;
}

const PRINTERS: Files = { "test:linux": "node test/linux.mjs", "test:macos": "node test/macos.mjs" };
const SLOW = "packages/kernel/test/integration/story/slow.test.ts";
const SHORT = "packages/kernel/test/integration/story/short.test.ts";
const MAC_ONLY = "packages/kernel/test/integration/story/mac-only.test.ts";
const UNIT = "packages/kernel/test/unit/story/long.test.ts";

function slowLines(stderr: string): string[] {
  return stderr.split("\n").filter((line) => line.includes("slow test file")).sort();
}

describe("the slow test files", () => {
  it("REQ-082/S-1/AC-6 names each integration file over 90 seconds, by the larger of its two runs, and fails nothing", async () => {
    const linux = [
      testLine(SLOW, "one", 60_000),
      testLine(SHORT, "one", 80_000),
      testLine(UNIT, "one", 200_000),
      testLine(SLOW, "two", 35_000),
    ].join("");
    const macos = [testLine(SLOW, "one", 60_000), testLine(SLOW, "two", 35_000), testLine(MAC_ONLY, "one", 91_000), MACOS_SUMMARY].join("");
    const { clone } = preflightRepo(PRINTERS, { "test/linux.mjs": printer(linux), "test/macos.mjs": printer(macos) }, CHANGE);
    const result = await preflight(clone);
    const thirdFile = mac ? [`preflight: slow test file: ${MAC_ONLY}: 91 s of tests (over 90 s)`] : [];
    expect(slowLines(result.stderr)).toEqual([...thirdFile, `preflight: slow test file: ${SLOW}: 95 s of tests (over 90 s)`]);
    expect(stepLine(result.stdout, "test-linux")?.startsWith("step test-linux pass")).toBe(true);
    expect(result.stdout).not.toContain("slow test file");
    expect(result.code).toBe(0);
  });

  it("REQ-082/S-1/AC-6 names the slow file of a failed run too, and not a file of exactly 90 seconds", async () => {
    const linux = testLine(SLOW, "one", 120_000) + testLine(SHORT, "one", 90_000);
    const { clone } = preflightRepo(PRINTERS, { "test/linux.mjs": printer(linux, 1), "test/macos.mjs": printer(MACOS_SUMMARY) }, CHANGE);
    const result = await preflight(clone);
    expect(slowLines(result.stderr)).toEqual([`preflight: slow test file: ${SLOW}: 120 s of tests (over 90 s)`]);
    expect(stepLine(result.stdout, "test-linux")?.startsWith("step test-linux fail")).toBe(true);
    expect(result.code).toBe(1);
  });
});
