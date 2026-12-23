import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { scannedDiff } from "../../../src/loop/state-commit.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { GITHUB_SECRET, NPM_SECRET } from "../../support/fake-secrets.ts";
import { fx, git, MAIN } from "../../support/story-repo.ts";
import { run, type RunResult } from "../../support/temp-workspace.ts";

const TRACKED = "config.ts";
const STAGED = "data.bin";

/**
 * A repository of three tracked files: `config.ts` holds a secret at line 3, and `data.bin`, which has a NUL byte, holds
 * another at line 3 in the index only.
 */
async function withRepo(fn: (root: string) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), "fx-secrets-"));
  const root = join(parent, "demo");
  const binary = "a\0b\nplain\n";
  try {
    await mkdir(join(root, ".factory"), { recursive: true });
    await writeFile(join(root, ".factory", "project.yaml"), "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n");
    await writeFile(join(root, TRACKED), `one\ntwo\nconst token = "${GITHUB_SECRET}";\n`);
    await writeFile(join(root, STAGED), binary);
    await git(["init", "-q", "-b", "main"], root);
    await git(["config", "user.name", "Ada"], root);
    await git(["config", "user.email", "ada@example.com"], root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await writeFile(join(root, STAGED), `${binary}${NPM_SECRET}\n`);
    await git(["add", STAGED], root);
    await writeFile(join(root, STAGED), binary);
    await fn(root);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/** `fx check secrets --stdin` fed `text`. */
async function scanStdin(root: string, text: string): Promise<RunResult> {
  const file = join(root, "..", "stdin.txt");
  await writeFile(file, text);
  return run("/bin/sh", ["-c", '"$0" "$1" check secrets --stdin < "$2"', process.execPath, MAIN, file], root);
}

/** Leaves `config.ts` unmerged, with three stages in the index and its first text on disk. */
async function conflict(root: string): Promise<void> {
  const text = await readFile(join(root, TRACKED), "utf8");
  await git(["reset", "-q", "--hard"], root);
  await git(["switch", "-q", "-c", "side"], root);
  for (const branch of ["side", "main"]) {
    await git(["switch", "-q", branch], root);
    await writeFile(join(root, TRACKED), text.replace("two", branch));
    await git(["commit", "-q", "-a", "-m", branch], root);
  }
  await run("git", ["merge", "side"], root);
  expect((await git(["ls-files", "--unmerged"], root)).split("\n")).toHaveLength(3);
  await writeFile(join(root, TRACKED), text);
}

/** The command found one secret: its line, the last line, and no secret in the output. */
function expectOneFound(result: RunResult, place: string, message: string, inputs: number): void {
  const output = result.stdout + result.stderr;
  expect(result.code, output).toBe(1);
  const rows = result.stdout.trimEnd().split("\n");
  expect(rows).toEqual([`${place} SECRET_FOUND ${message}`, `1 secrets in ${String(inputs)} inputs`]);
  for (const secret of [GITHUB_SECRET, NPM_SECRET]) expect(output).not.toContain(secret);
}

describe("REQ-057/S-1 fx check secrets", () => {
  it("REQ-057/S-1/AC-3 finds the secret of the tree, the index, a file and standard input", async () => {
    await withRepo(async (root) => {
      const tracked = `${TRACKED} holds a secret: pattern github-token, ${fingerprintText(GITHUB_SECRET)}`;
      const staged = `${STAGED} holds a secret: pattern npm-token, ${fingerprintText(NPM_SECRET)}`;
      const fed = `standard input holds a secret: pattern npm-token, ${fingerprintText(NPM_SECRET)}`;
      expectOneFound(await fx(["check", "secrets"], root), `${TRACKED}:3`, tracked, 3);
      expectOneFound(await fx(["check", "secrets", "--staged"], root), `${STAGED}:3`, staged, 1);
      expectOneFound(await scanStdin(root, `first\n${NPM_SECRET}\n`), "standard input:2", fed, 1);
      expectOneFound(await fx(["check", "secrets", "--files", TRACKED, "missing.ts"], root), `${TRACKED}:3`, tracked, 1);
      // An unmerged file has one index entry per stage, and is still one input.
      await conflict(root);
      expectOneFound(await fx(["check", "secrets"], root), `${TRACKED}:3`, tracked, 3);
    });
  });

  it("REQ-057/S-1/AC-3 the JSON output gives the detector, the fingerprint and the number of inputs", async () => {
    await withRepo(async (root) => {
      const result = await fx(["check", "secrets", "--files", TRACKED, "--json"], root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const report = JSON.parse(result.stdout) as { readonly problems: readonly unknown[]; readonly inputs: number };
      expect(report.inputs).toBe(1);
      expect(report.problems).toHaveLength(1);
      expect(report.problems[0]).toMatchObject({
        path: TRACKED,
        line: 3,
        code: "SECRET_FOUND",
        detector: "github-token",
        fingerprint: fingerprintText(GITHUB_SECRET),
      });
      expect(result.stdout + result.stderr).not.toContain(GITHUB_SECRET);
    });
  });

  it("REQ-057/S-1/AC-3 accepts no path after --files and refuses --stdin with --files", async () => {
    await withRepo(async (root) => {
      const none = await fx(["check", "secrets", "--files"], root);
      expect(none.code, none.stdout + none.stderr).toBe(0);
      const both = await fx(["check", "secrets", "--stdin", "--files"], root);
      expect(both.code, both.stdout + both.stderr).toBe(2);
    });
  });

  it("REQ-057/S-1/AC-3 a diff that git cannot make is a problem, never an empty diff", async () => {
    await withRepo(async (root) => {
      expect(scannedDiff).toBeTypeOf("function");
      const result = await scannedDiff(root, ["no-such-revision..HEAD"]);
      expect(result).not.toHaveProperty("diff");
      expect("problems" in result ? result.problems.map((item: Problem) => item.code) : []).toEqual(["SECRET_SCAN_FAILED"]);
    });
  });
});
