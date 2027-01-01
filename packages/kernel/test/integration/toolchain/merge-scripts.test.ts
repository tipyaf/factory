import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SAST_TIME_LIMIT_MS } from "../../../src/check/sast.ts";
import { CI_CHECKS, CODE_CHECKS, findReviews } from "../../../../../scripts/merge.ts";
import { STEP_NAMES } from "../../../../../scripts/preflight-check.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

/** The code of the gate: the fixture commits it to its main, and runs it from there. */
const GATE = ["merge.ts", "check-records.sh", "preflight-check.ts", "request-reuse.ts"] as const;
const RECORDS = join(repoRoot, "scripts", "check-records.sh");
const WATCH = join(repoRoot, "scripts", "ci-watch.sh");
const STATE = ".factory/state/runs.jsonl";
const PULL = "7";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temporary(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "merge-scripts-")));
  dirs.push(dir);
  return dir;
}

interface Result {
  readonly code: number | null;
  readonly out: string;
}

/** Without the settings of the merge that the machine has. */
function exec(command: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Result {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("FACTORY_") && name !== "FX_REVIEW_RECORDS"));
  const result = spawnSync(command, args, { encoding: "utf8", env: { ...inherited, ...env } });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

function records(...ids: string[]): string {
  return ids.map((id) => `${JSON.stringify({ id })}\n`).join("");
}

function commit(root: string, files: Readonly<Record<string, string>>): string {
  for (const [path, text] of Object.entries(files)) write(join(root, path), text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "change");
  return git(root, "rev-parse", "HEAD");
}

/** A `gh` that answers from the files of its folder; `gh pr merge` marks the pull request as merged. */
function fakeGh(parent: string, files: Readonly<Record<string, string>>): string {
  const bin = join(parent, "bin");
  for (const [name, text] of Object.entries(files)) write(join(bin, "answers", name), text);
  const script = [
    "#!/bin/sh",
    'd=$(dirname "$0")/answers',
    'case "$*" in',
    '  "pr merge "*) echo "$*" > "$d/merged" ;;',
    '  *"-q .headRefOid"*) cat "$d/head" ;;',
    '  *state,mergeCommit*) if [ -f "$d/merged" ]; then echo "MERGED cccccccccccc"; else echo "OPEN "; fi ;;',
    '  "pr view "*) cat "$d/view" ;;',
    '  "pr list "*) cat "$d/list" ;;',
    '  *"/files?"*) cat "$d/files" ;;',
    '  *"/code-scanning/analyses?"*) cat "$d/analyses" ;;',
    '  *"/code-scanning/alerts?"*) cat "$d/alerts" ;;',
    '  *"/compare/"*) cat "$d/behind" ;;',
    "  *) exit 1 ;;",
    "esac",
    "",
  ].join("\n");
  chmodSync(write(join(bin, "gh"), script), 0o755);
  return bin;
}

interface Fixture {
  readonly parent: string;
  /** The clone the branch and main are written in. */
  readonly work: string;
  /** The read clone. */
  readonly clone: string;
  readonly head: string;
  /** scripts/merge.ts of the read clone. */
  readonly merge: string;
  readonly env: Readonly<Record<string, string>>;
}

/**
 * A kernel whose exit check prints `exit`, and whose `check scope --base <commit>` calls a change under packages/ code.
 * Its `review gate` says what the file `gate` of FX_REVIEW_RECORDS holds, else closed, with the exit code of the file
 * `code`; it refuses another folder than its own clone, a clone whose origin/main holds the head, and one that lacks the
 * head or the branch review-set. Its `check sast` reads the folder it runs in, and finds a file unsafe.ts under packages/;
 * when FAKE_LATER names a folder, its files become the answers of the fake `gh` while the scan runs.
 */
function kernel(exit: string): string {
  return [
    'import { spawnSync } from "node:child_process";',
    'import { cpSync, existsSync, readFileSync } from "node:fs";',
    'import { fileURLToPath } from "node:url";',
    "const [command, action, flag, base, last, head] = process.argv.slice(2);",
    'const git = (...args) => spawnSync("git", args).status === 0;',
    "const kept = (name, other) => { const path = `${process.env.FX_REVIEW_RECORDS}/${name}`; return existsSync(path) ? readFileSync(path, 'utf8') : other; };",
    'if (command === "review") {',
    `  const asked = action === "gate" && flag === "--pr" && base === "${PULL}" && last === "--head" && git("cat-file", "-e", head);`,
    '  const here = `${process.cwd()}/` === fileURLToPath(new URL("../../../../", import.meta.url));',
    '  const sound = asked && here && git("rev-parse", "--verify", "origin/review-set") && !git("merge-base", "--is-ancestor", head, "origin/main");',
    '  process.stdout.write(sound ? kept("gate", "REVIEW GATE closed not measured\\n") : "REVIEW GATE refused the clone is not ready\\n");',
    '  process.exitCode = Number(kept("code", "1"));',
    "} else",
    'if (command === "check" && action === "sast") {',
    '  if (process.env.FAKE_LATER) cpSync(process.env.FAKE_LATER, process.env.FAKE_ANSWERS, { recursive: true });',
    '  const found = existsSync("packages/kernel/src/unsafe.ts");',
    '  process.stdout.write(found ? "unsafe.ts SAST_FINDING\\n1 problems in 1 files, 0 accepted\\n" : "0 problems in 1 files, 0 accepted\\n");',
    '  process.exitCode = found ? 1 : 0;',
    '} else if (command === "check") {',
    '  const changed = spawnSync("git", ["diff", "--name-only", base, "HEAD"], { encoding: "utf8" }).stdout;',
    '  const known = action === "scope" && flag === "--base" && changed !== "";',
    '  if (known) process.stdout.write(JSON.stringify({ kind: changed.includes("packages/") ? "code" : "document" }));',
    `} else process.stdout.write(${JSON.stringify(`${exit}\n`)});`,
    "",
  ].join("\n");
}

/** A bare origin whose main has two records and a kernel that prints `exit`, and a docs pull request with the records `head`. */
function fixture(head: readonly string[] = ["a", "b", "c"], exit = "exit check: 0 problems"): Fixture {
  const parent = temporary();
  git(parent, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(parent, "clone", "-q", "origin.git", "work");
  const work = join(parent, "work");
  git(work, "switch", "-q", "-c", "main");
  const gate = Object.fromEntries(GATE.map((name) => [`scripts/${name}`, readFileSync(join(repoRoot, "scripts", name), "utf8")]));
  commit(work, { ...gate, "package.json": `{"type":"module"}\n`, [STATE]: records("a", "b"), "packages/kernel/src/cli/main.ts": kernel(exit) });
  git(work, "push", "-q", "origin", "main");
  git(parent, "clone", "-q", "origin.git", "read");
  git(work, "push", "-q", "origin", "main:refs/heads/review-set"); // after the clone: the script has to fetch it
  git(work, "switch", "-q", "-c", "topic");
  const sha = commit(work, { [STATE]: records(...head), "docs/a.md": "text\n" });
  git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
  const view = { headRefOid: sha, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", changedFiles: 2, statusCheckRollup: CI_CHECKS.map((name) => ({ name, conclusion: "SUCCESS" })) };
  const bin = fakeGh(parent, { head: `${sha}\n`, view: JSON.stringify(view), files: `docs/a.md\n${STATE}\n`, behind: "0\n" });
  const clone = join(parent, "read");
  const reviews = join(parent, "reviews");
  write(join(reviews, `verify-pr-${PULL}.md`), `VERDICT GO ${sha}\n`);
  return { parent, work, clone, head: sha, merge: join(clone, "scripts", "merge.ts"), env: { PATH: `${bin}:${process.env["PATH"] ?? ""}`, FACTORY_READ_CLONE: clone, FACTORY_PROOF_DIRS: reviews } };
}

describe("scripts/merge.ts", () => {
  it("answers READY on a sound docs pull request, and merges and writes the coordination line with --do only", () => {
    const { parent, head, merge, env } = fixture();
    const merged = join(parent, "bin", "answers", "merged");
    const coord = write(join(parent, "coord.md"), "first line\n");
    const all = { ...env, FACTORY_COORD_LOG: coord };

    const dry = exec(process.execPath, [merge, PULL, head], all);
    expect(dry.out).toBe(`READY #7 ${head.slice(0, 8)} (docs/specs, 2 checks): dry run, nothing merged. Add --do to merge.\n`);
    expect(dry.code).toBe(0);
    expect(existsSync(merged)).toBe(false);
    expect(readFileSync(coord, "utf8")).toBe("first line\n");

    const done = exec(process.execPath, [merge, PULL, head, "--note", "BOARD:\ndone", "--do"], all);
    expect(done.code).toBe(0);
    expect(readFileSync(merged, "utf8")).toBe(`pr merge 7 --repo tipyaf/factory --merge --match-head-commit ${head}\n`);
    expect(readFileSync(coord, "utf8")).toMatch(new RegExp(`^first line\\n\\S+Z \\[orchestrator\\] MERGED #7 cccccccc \\(head ${head.slice(0, 8)}, docs/specs, checks 2/2\\)\\. BOARD: done\\n$`));
  });

  it("refuses a docs pull request whose review is missing or of another head, and merges nothing", () => {
    const { parent, head, merge, env } = fixture();
    const all = { ...env, FACTORY_COORD_LOG: write(join(parent, "coord.md"), "") };
    const report = join(env["FACTORY_PROOF_DIRS"] ?? "", `verify-pr-${PULL}.md`);
    write(report, `VERDICT GO ${"0".repeat(40)}\n`);
    const other = exec(process.execPath, [merge, PULL, head, "--do"], all);
    expect(other.out).toContain(`- review report ${report}: it reviewed ${"0".repeat(40)}, not ${head}`);
    rmSync(report);
    const missing = exec(process.execPath, [merge, PULL, head, "--do"], all);
    expect(missing.out).toContain(`- no review report verify-pr-${PULL}.md`);
    expect([other.code, missing.code]).toEqual([1, 1]);
    expect(existsSync(join(parent, "bin", "answers", "merged"))).toBe(false);
  });

  it("asks fx review gate in the read clone, reads its word and not its exit code, and asks for the report on closed only", () => {
    const { parent, work, head, merge, env } = fixture();
    const kept = join(parent, "records");
    const report = join(env["FACTORY_PROOF_DIRS"] ?? "", `verify-pr-${PULL}.md`);
    const judged = (gate: string, code: string): Result => {
      write(join(kept, "gate"), gate);
      write(join(kept, "code"), code);
      return exec(process.execPath, [merge, PULL, head], { ...env, FX_REVIEW_RECORDS: kept });
    };
    const refused = (why: string): Result => ({ code: 1, out: `REFUSED #7 ${head.slice(0, 8)} (docs/specs, 2 checks)\n- ${why}\n` });
    expect(judged("REVIEW GATE closed not measured\n", "0").out).toContain("READY #7");
    expect(judged("REVIEW GATE refused there is no record\n", "0")).toEqual(refused("fx review gate: there is no record"));
    expect(judged("", "0")).toEqual(refused("fx review gate: no answer"));
    rmSync(report);
    expect(judged("REVIEW GATE pass GO\n", "1").out).toContain("READY #7");
    expect(judged("REVIEW GATE closed not measured\n", "0")).toEqual(refused(`no review report verify-pr-${PULL}.md in the folders of FACTORY_PROOF_DIRS (fx review gate is closed: not measured)`));

    // Without the branch of the set, the gate could not read its measure.
    git(work, "push", "-q", "origin", ":refs/heads/review-set");
    const unset = judged("REVIEW GATE pass GO\n", "0");
    expect(unset.out).toContain("- fx review gate: no answer");
    expect(unset.out).toContain("fetch failed");
    expect(unset.code).toBe(1);
  });

  it.each(["closed not measured", "pass GO"])("refuses a lost record of main and a problem of the exit check when the review gate says %s, and merges nothing", (answer) => {
    const { parent, head, merge, env } = fixture(["b", "c"], "EXIT_ADR_INDEX docs/decisions/README.md");
    const kept = join(parent, "records");
    write(join(kept, "gate"), `REVIEW GATE ${answer}\n`);
    const result = exec(process.execPath, [merge, PULL, head, "--do"], { ...env, FX_REVIEW_RECORDS: kept, FACTORY_COORD_LOG: write(join(parent, "coord.md"), "") });
    expect(result.out).not.toContain("review");
    expect(result.code).toBe(1);
    expect(result.out).toContain("- check-records.sh: problem or no answer");
    expect(result.out).toContain("- fx status check on main + this head: EXIT_ADR_INDEX docs/decisions/README.md");
    expect(existsSync(join(parent, "bin", "answers", "merged"))).toBe(false);
  });

  it("refuses when the read clone, whose kernel judges, is not clean code of main", () => {
    const { clone, head, merge, env } = fixture();
    write(join(clone, "note.txt"), "draft\n");
    expect(exec(process.execPath, [merge, PULL, head], env).out).toContain("the read clone has uncommitted changes");
    commit(clone, { "note.txt": "committed here only\n" });
    const other = exec(process.execPath, [merge, PULL, head], env);
    expect(other.out).toContain("the read clone is not on a commit of main");
    expect(other.code).toBe(1);
  });

  it("refuses when its own code, check-records.sh included, is not a clean commit of main", () => {
    const { parent, work, head, env } = fixture();
    const from = (folder: string): Result => exec(process.execPath, [join(parent, folder, "scripts", "merge.ts"), PULL, head], env);
    git(parent, "clone", "-q", "origin.git", "tool");
    expect(from("tool").out).toContain("READY #7");

    // The checkout of the pull request itself: clean, but its HEAD is not on main.
    expect(git(work, "status", "--porcelain")).toBe("");
    const branch = from("work");
    expect(branch.out).toContain("- the gate's own code is not on a commit of main");

    write(join(parent, "tool", "scripts", "check-records.sh"), `echo "head: ${head} "\n`);
    const changed = from("tool");
    expect(changed.out).toContain("- the gate's own code has uncommitted changes");

    for (const name of GATE) write(join(parent, "loose", "scripts", name), readFileSync(join(repoRoot, "scripts", name), "utf8"));
    write(join(parent, "loose", "package.json"), `{"type":"module"}\n`);
    const loose = from("loose");
    expect(loose.out).toContain("- the gate's own code is not in a git checkout");
    expect([branch.code, changed.code, loose.code]).toEqual([1, 1, 1]);
  });

  it("refuses when its own code is an old one of main, and not when only other files moved", () => {
    const { clone, work, head, merge, env } = fixture();
    git(work, "switch", "-q", "main");
    commit(work, { "docs/c.md": "main moves\n" });
    git(work, "push", "-q", "origin", "main");
    expect(exec(process.execPath, [merge, PULL, head], env).out).toContain("READY #7");

    commit(work, { "scripts/check-records.sh": "exit 1\n" });
    git(work, "push", "-q", "origin", "main");
    const old = exec(process.execPath, [merge, PULL, head], env);
    const why = "is not the code main has now: update that checkout";
    expect(old.out).toContain(`- the gate's own code ${why}`);
    expect(old.out).toContain(`the read clone ${why}`);
    expect(old.code).toBe(1);
    expect(git(clone, "status", "--porcelain")).toBe("");
  });

  it("refuses a code pull request whose head the SAST scan does not pass, and scans the result of the merge, not the read clone", () => {
    const { parent, work, merge, env } = fixture();
    const head = commit(work, { "packages/kernel/src/unsafe.ts": "export const x = 1;\n" });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
    const waited = join(parent, "sast-timeout");
    // Notes how long the script waits for the scan.
    const spy = write(
      join(parent, "spy.mjs"),
      [
        'import childProcess from "node:child_process";',
        'import { writeFileSync } from "node:fs";',
        'import { syncBuiltinESMExports } from "node:module";',
        "const { execFile } = childProcess;",
        "childProcess.execFile = (command, args, options, done) => {",
        `  if (args.includes("sast")) writeFileSync(${JSON.stringify(waited)}, String(options.timeout));`,
        "  return execFile(command, args, options, done);",
        "};",
        "syncBuiltinESMExports();",
        "",
      ].join("\n"),
    );
    const result = exec(process.execPath, ["--import", spy, merge, PULL, head], env);
    expect(result.out).toContain("- fx check sast on the head: unsafe.ts SAST_FINDING");
    expect(result.code).toBe(1);
    // The check ends itself at its time limit, and has to be heard.
    expect(Number(readFileSync(waited, "utf8"))).toBeGreaterThan(SAST_TIME_LIMIT_MS);
  });

  it("scans with the kernel of main, not with the one the pull request brings", () => {
    const { work, merge, env } = fixture();
    const own = 'process.stdout.write("0 problems in 1 files, 0 accepted\\n");\n';
    const head = commit(work, { "packages/kernel/src/unsafe.ts": "export const x = 1;\n", "packages/kernel/src/cli/main.ts": own });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
    const result = exec(process.execPath, [merge, PULL, head], env);
    expect(result.out).toContain("- fx check sast on the head: unsafe.ts SAST_FINDING");
    expect(result.code).toBe(1);
  });

  it("judges a code pull request by what GitHub says once the scan has ended", () => {
    const { parent, work, merge, env } = fixture();
    const head = commit(work, { "packages/kernel/src/x.ts": "export const x = 1;\n" });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
    const answers = join(parent, "bin", "answers");
    const later = join(parent, "later");
    const view = (gate: string): string =>
      JSON.stringify({ headRefOid: head, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", changedFiles: 3, statusCheckRollup: [{ context: "factory-box/gate", state: gate }] });
    write(join(answers, "view"), view("SUCCESS"));
    write(join(answers, "analyses"), "/language:actions\n/language:javascript-typescript\n");
    write(join(answers, "alerts"), "");
    write(join(later, "view"), view("FAILURE"));
    write(join(later, "alerts"), "#5 packages/kernel/src/x.ts\n");
    write(join(later, "behind"), "1\n");
    const result = exec(process.execPath, [merge, PULL, head], { ...env, FAKE_LATER: later, FAKE_ANSWERS: answers });
    expect(result.out).toContain("- check factory-box/gate=FAILURE");
    expect(result.out).toContain("- open CodeQL alerts: #5 packages/kernel/src/x.ts");
    expect(result.out).toContain("- head is behind main by 1 (");
    expect(result.code).toBe(1);
  });

  it.each(["packages/kernel/sast/rules.yaml", "packages/kernel/package.json"])("refuses when the read clone is behind main on %s, which the SAST scan reads", (path) => {
    const { work, head, merge, env } = fixture();
    git(work, "switch", "-q", "main");
    commit(work, { [path]: "{}\n" });
    git(work, "push", "-q", "origin", "main");
    expect(exec(process.execPath, [merge, PULL, head], env).out).toContain("the read clone is not the code main has now");
  });

  it("judges a pull request by the table of main, also one that changes the table or was cut before main changed it", () => {
    const { work, clone, head, merge, env } = fixture();
    const main = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
    // The real `fx check scope`; the exit check stays the invented one.
    const real = [
      'import { spawnSync } from "node:child_process";',
      "const args = process.argv.slice(2);",
      'if (args[0] === "review") process.stdout.write("REVIEW GATE closed not measured\\n");',
      `else if (args[0] === "check" && args[1] === "scope") process.stdout.write(spawnSync(process.execPath, [${JSON.stringify(main)}, ...args], { encoding: "utf8" }).stdout);`,
      'else process.stdout.write("exit check: 0 problems\\n");',
      "",
    ].join("\n");
    const table = (...documents: string[]): string => JSON.stringify({ format: 1, documents: documents.map((path) => ({ path, tests: [] })), checks: [] });
    const toMain = (files: Readonly<Record<string, string>>): void => {
      git(work, "switch", "-q", "main");
      commit(work, files);
      git(work, "push", "-q", "origin", "main");
      git(clone, "pull", "-q", "origin", "main");
      git(work, "switch", "-q", "topic");
    };
    const judged = (sha: string): string => {
      git(work, "push", "-q", "-f", "origin", `${sha}:refs/pull/${PULL}/head`);
      return /\((?:code|docs\/specs)(?=,)/.exec(exec(process.execPath, [merge, PULL, sha], env).out)?.[0].slice(1) ?? "";
    };

    toMain({ "packages/kernel/src/cli/main.ts": real, ".factory/check-scope.yaml": table("docs/", ".factory/state/") });
    expect(judged(head)).toBe("docs/specs");
    const notes = commit(work, { "notes/a.md": "text\n" });
    expect(judged(notes)).toBe("code");
    expect(judged(commit(work, { ".factory/check-scope.yaml": table("docs/", ".factory/state/", "notes/", ".factory/") }))).toBe("code");

    git(work, "reset", "-q", "--hard", notes);
    toMain({ ".factory/check-scope.yaml": table("docs/", ".factory/state/", "notes/") });
    expect(judged(notes)).toBe("docs/specs");
    git(work, "merge", "-q", "-m", "join main", "main");
    const joined = git(work, "rev-parse", "HEAD");
    toMain({ ".factory/check-scope.yaml": table("docs/", ".factory/state/") });
    expect(judged(joined)).toBe("code");
  });

  it("answers READY on a sound code pull request only with its analyses, no open alert and a proof of the macOS tests on the head", () => {
    const { parent, work, merge, env } = fixture();
    const source = "packages/kernel/src/x.ts";
    const steps = ".factory/state/steps.jsonl";
    const checked = commit(work, { [source]: "export const x = 1;\n" });
    const record = { step: "request_checked", target: "REQ-1", head: checked, result: "pass", platform: "darwin", checks: [{ name: "unit tests", ok: true }, { name: "integration tests", ok: true }] };
    const head = commit(work, { [steps]: `${JSON.stringify(record)}\n` });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);

    const answer = (name: string, text: string): string => write(join(parent, "bin", "answers", name), text);
    const checks = [...CI_CHECKS, ...CODE_CHECKS].map((name) => ({ name, conclusion: "SUCCESS" }));
    answer("head", `${head}\n`);
    answer("view", JSON.stringify({ headRefOid: head, state: "OPEN", isDraft: false, baseRefName: "main", mergeable: "MERGEABLE", changedFiles: 4, statusCheckRollup: checks }));
    answer("files", `docs/a.md\n${STATE}\n${source}\n${steps}\n`);
    const analyses = "/language:actions\n/language:javascript-typescript\n";
    answer("analyses", analyses);
    answer("alerts", "");
    const proofs = env["FACTORY_PROOF_DIRS"] ?? "";
    write(join(proofs, `verify-pr-${PULL}.md`), `VERDICT GO ${head}\n`);
    const block = (macos: string, ...relies: string[]): string =>
      [
        "<!-- preflight v1 -->",
        "preflight v1",
        `head ${head}`,
        `base ${git(work, "rev-parse", "main")}`,
        "platform darwin",
        ...relies,
        ...STEP_NAMES.map((name) => `step ${name} pass${name === "test-macos" ? ` ${macos}` : ""}`),
        "result pass",
        "<!-- /preflight -->",
        "",
      ].join("\n");
    const proof = join(proofs, "pr7.preflight.log");
    const run = (): Result => exec(process.execPath, [merge, PULL, head], env);
    const ready = `READY #7 ${head.slice(0, 8)} (code, 5 checks, proof pr7.preflight.log): dry run, nothing merged. Add --do to merge.\n`;
    const noProof = "- no proof of the macOS tests for this head";

    write(proof, block("pnpm test:macos exit 0, 182 test files and 720 tests passed"));
    expect(run()).toEqual({ code: 0, out: ready });
    // A reduced run is never a proof, even with the record it relies on at the head: the branch writes that record.
    const partial = `REFUSED #7 ${head.slice(0, 8)} (code, 5 checks)\n${noProof}: pr7.preflight.log ran them in part only; a reduced preflight is never a proof (run pnpm test:macos)\n`;
    write(proof, block("host tests", `relies request-check REQ-1 ${checked}`));
    expect(run()).toEqual({ code: 1, out: partial });
    write(proof, block("pnpm test:macos exit 0, 182 test files and 720 tests passed", `relies request-check REQ-1 ${checked}`));
    expect(run()).toEqual({ code: 1, out: partial });
    write(proof, block("pnpm test:macos exit 0"));
    expect(run()).toEqual({ code: 1, out: partial });
    write(proof, block("host tests"));
    expect(run()).toEqual({ code: 1, out: partial });

    write(proof, block("pnpm test:macos exit 0, 182 test files and 720 tests passed"));
    answer("alerts", "#5 packages/kernel/src/x.ts\n");
    expect(run().out).toContain("- open CodeQL alerts: #5 packages/kernel/src/x.ts");
    answer("alerts", "");
    answer("analyses", "/language:actions\n");
    expect(run().out).toContain(
      "- CodeQL alerts: no analysis /language:javascript-typescript for this head yet: wait for a CodeQL run that is still going; if none started, push an empty commit, and the new head then needs its review and its macOS proof again",
    );
    answer("analyses", analyses);
    rmSync(proof);
    write(join(proofs, "notes.log"), block("pnpm test:macos exit 0, 182 test files and 720 tests passed"));
    const unnamed = run();
    expect(unnamed.out).toContain(noProof);
    expect(unnamed.code).toBe(1);
  });

  it("names a missing setting and reads nothing", () => {
    const sha = "a".repeat(40);
    const merge = join(repoRoot, "scripts", "merge.ts");
    expect(exec(process.execPath, [merge, PULL, sha])).toEqual({ code: 2, out: "merge: FACTORY_READ_CLONE is not set\n" });
    expect(exec(process.execPath, [merge, PULL, sha, "--do"], { FACTORY_READ_CLONE: "/nowhere" })).toEqual({ code: 2, out: "merge: --do needs FACTORY_COORD_LOG, the path of the coordination log\n" });
  });
});

describe("findReviews", () => {
  it("reads verify-pr-<number>.md of each proof folder, and marks one it cannot read", () => {
    const [first, second, third] = [temporary(), temporary(), temporary()];
    const text = `VERDICT GO ${"a".repeat(40)}\n`;
    write(join(first, "verify-pr-12.md"), text);
    write(join(first, "verify-pr-123.md"), "another pull request");
    write(join(first, "verify-pr-12-r2.md"), "another name");
    mkdirSync(join(second, "verify-pr-12.md"));
    expect(findReviews("12", [first, second, third, join(third, "absent")])).toEqual([
      { path: join(first, "verify-pr-12.md"), text },
      { path: join(second, "verify-pr-12.md"), text: undefined },
    ]);
    expect(findReviews("12", [])).toEqual([]);
  });
});

describe("scripts/check-records.sh", () => {
  const compare = (...files: string[]): Result => {
    const dir = temporary();
    return exec("bash", [RECORDS, "--compare", ...files.map((text, index) => write(join(dir, `${String(index)}.jsonl`), text))]);
  };
  const base = records("a", "b", "c");
  const branch = records("a", "b", "c", "X", "Y");
  const main = records("a", "b", "c", "M1", "M2");

  it.each([
    ["accepts added lines", 0, "case=prefix-exact main=3 head=5 added=2", [base, branch]],
    ["refuses lines in another order", 1, "only 1/3 origin/main lines found in head", [base, records("b", "a", "c", "d")]],
    ["refuses a repeated line", 1, "duplicate lines in head: 1", [base, records("a", "b", "c", "c")]],
    ["refuses a line that is not JSON", 1, "INVALID JSON head line 4", [base, `${base}{oops\n`]],
    ["refuses a union that lost a line of the branch", 1, "branch lines lost: 1", [main, records("a", "b", "c", "M1", "M2", "X"), base, branch]],
    ["accepts a complete union", 0, "branch lines lost: 0", [main, records("a", "b", "c", "M1", "M2", "X", "Y"), base, branch]],
  ] as const)("%s", (_name, code, text, files) => {
    const result = compare(...files);
    expect(result.out).toContain(text);
    expect(result.code).toBe(code);
  });

  it("reads a pull request: added records pass, and a union with main that lost a record of the branch does not", () => {
    const { work, head, env } = fixture();
    const good = exec("bash", [RECORDS, PULL], env);
    expect(good.out).toContain(`head: ${head} (gh headRefOid: ${head})`);
    expect(good.out).toContain(`${STATE}: OK case=prefix-exact main=2 head=3 added=1`);
    expect(good.code).toBe(0);

    git(work, "switch", "-q", "main");
    commit(work, { [STATE]: records("a", "b", "m") });
    git(work, "push", "-q", "origin", "main");
    git(work, "switch", "-q", "topic");
    git(work, "merge", "-q", "-s", "ours", "-m", "join main", "main");
    commit(work, { [STATE]: records("a", "b", "m") });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
    commit(work, { "docs/b.md": "text\n", [STATE]: records("a", "b", "m", "later") });
    git(work, "push", "-q", "origin", `HEAD:refs/pull/${PULL}/head`);
    git(work, "switch", "-q", "main");
    commit(work, { "docs/c.md": "main moves again\n" });
    git(work, "push", "-q", "origin", "main");
    const lost = exec("bash", [RECORDS, PULL], env);
    expect(lost.out).toContain("branch lines lost: 1");
    expect(lost.code).toBe(1);
  });

  it("stops on a missing setting and on a clone that cannot fetch", () => {
    expect(exec("bash", [RECORDS, PULL])).toEqual({ code: 2, out: "ERROR: FACTORY_READ_CLONE is not set\n" });
    expect(exec("bash", [RECORDS, PULL], { FACTORY_READ_CLONE: temporary() }).code).toBe(1);
  });

  it("keeps its files in TMPDIR, and stops when it cannot write there", () => {
    const { env } = fixture();
    const result = exec("bash", [RECORDS, PULL], { ...env, TMPDIR: join(temporary(), "missing") });
    expect(result.out).toContain("ERROR: no temporary folder");
    expect(result.code).toBe(1);
  });
});

describe("scripts/ci-watch.sh", () => {
  it("prints a baseline, then what changed only, and keeps its state when gh fails", () => {
    const parent = temporary();
    const reports = join(parent, "reports");
    const answer = join(parent, "bin", "answers", "list");
    const item = (head: string, conclusion: string): string => JSON.stringify([{ number: 7, title: "t", headRefOid: head.repeat(40), mergeable: "MERGEABLE", statusCheckRollup: [{ name: "suite", conclusion }] }]);
    const env = { PATH: `${fakeGh(parent, { list: item("a", "") })}:${process.env["PATH"] ?? ""}`, FACTORY_REPORTS: reports };
    const pass = (): string[] => {
      const result = exec("bash", [WATCH], env);
      expect(result.code).toBe(0);
      return result.out.split("\n").filter((line) => line !== "").map((line) => line.replace(/^\S+Z \[local\] CI /, ""));
    };
    expect(pass()).toEqual(["#7 aaaaaaa baseline at watch start: mergeable=MERGEABLE, checks: suite=PENDING"]);
    expect(pass()).toEqual([]);
    writeFileSync(answer, item("b", "SUCCESS"));
    expect(pass()).toEqual(["#7 bbbbbbb head moved aaaaaaa -> bbbbbbb", "#7 bbbbbbb suite: SUCCESS (was PENDING)"]);

    const before = readFileSync(join(reports, "ci-state.json"), "utf8");
    rmSync(answer);
    expect(exec("bash", [WATCH], env).code).toBe(1);
    expect(readFileSync(join(reports, "ci-state.json"), "utf8")).toBe(before);
    writeFileSync(answer, "[]");
    expect(pass()).toEqual(["#7 bbbbbbb left the open list (merged or closed since last pass)"]);
  });

  it("keeps its files in TMPDIR, and stops when it cannot write there", () => {
    const parent = temporary();
    const env = { PATH: `${fakeGh(parent, { list: "[]" })}:${process.env["PATH"] ?? ""}`, FACTORY_REPORTS: join(parent, "reports") };
    expect(exec("bash", [WATCH], env).code).toBe(0);
    expect(exec("bash", [WATCH], { ...env, TMPDIR: join(parent, "missing") }).code).toBe(1);
  });

  it("names its missing setting", () => {
    expect(exec("bash", [WATCH])).toEqual({ code: 2, out: "ci-watch: FACTORY_REPORTS is not set\n" });
  });
});
