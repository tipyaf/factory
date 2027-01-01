import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { sastArgs, sastPin } from "../../../src/check/sast.ts";
import { runSast, sastLines } from "../../../src/loop/sast.ts";
import { exists } from "../../../src/loop/util.ts";
import { fx, git } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const RULE = "my-rule";
const CANARY = "canary.ts";
const CANARY_TEXT = "export const canary = 1;\n";
const TARGETS = ["src/a.js", "test/b.test.js"];
const RULES = { rules: [{ id: RULE, canary: { files: [{ name: CANARY, text: () => CANARY_TEXT }], found: [CANARY] } }] };

const FILES: Readonly<Record<string, string>> = {
  "src/a.js": "export const a = 1;\n\nexport const b = a;\n",
  "test/b.test.js": "export const c = 2;\n",
  "README.md": "# Demo\n",
};

async function writeAll(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

interface Hit {
  readonly path: string;
  readonly line: number;
  /** The last line of the finding, when it is not the first one. */
  readonly endLine?: number;
}

/** What the scanner prints for a whole scan of `scanned` that found `hits`. */
function answer(scanned: readonly string[], hits: readonly Hit[] = []): string {
  return JSON.stringify({
    version: "2.2.0",
    results: hits.map(({ path, line, endLine = line }) => ({ check_id: `tmp.x.${RULE}`, path, start: { line, col: 1 }, end: { line: endLine, col: 9 } })),
    errors: [],
    paths: { scanned },
    skipped_rules: [],
  });
}

const CANARY_FOUND = answer([CANARY], [{ path: CANARY, line: 1 }]);

interface Call {
  readonly program: string;
  readonly cwd: string;
  readonly mode: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** The files of the scanned folder at the time of the call, by path. */
  readonly files: Readonly<Record<string, string>>;
}

interface World {
  readonly parent: string;
  readonly root: string;
  readonly bin: string;
  readonly rulesFile: string;
  /** Writes the fake `opengrep`, whose shell lines `after` run once the call is logged. */
  install(after: readonly string[]): Promise<void>;
  scan(options?: { readonly pathVariable?: string; readonly trackedFile?: string; readonly timeLimitMs?: number; readonly digest?: string; readonly root?: string }): ReturnType<typeof runSast>;
  calls(): Promise<Call[]>;
}

/** Shell lines that print `first` on the first call and `second` on the next ones. */
function answers(first: string, second: string): string[] {
  return ['if [ "$n" = 1 ]; then', "cat <<'ANSWER'", first, "ANSWER", "else", "cat <<'ANSWER'", second, "ANSWER", "fi"];
}

async function filesOf(folder: string): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isDirectory()) files[relative(folder, path).split(sep).join("/")] = await readFile(path, "utf8");
  }
  return files;
}

/** A git repository that tracks `FILES`, and a fake scanner reached through a link; all of it is removed afterwards. */
async function withWorld(fn: (world: World) => Promise<void>): Promise<void> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-sast-test-")));
  const [root, bin, real, log] = [join(parent, "demo"), join(parent, "bin"), join(parent, "real"), join(parent, "log")];
  const rulesFile = join(parent, "rules.yaml");
  const program = join(real, "opengrep");
  try {
    for (const folder of [root, bin, real, log]) await mkdir(folder);
    await symlink(program, join(bin, "opengrep"));
    await writeFile(rulesFile, `rules:\n  - id: ${RULE}\n`);
    await writeAll(root, FILES);
    await git(["init", "-q", "-b", "main"], root);
    await git(["add", "-A"], root);
    await writeAll(root, { "src/untracked.js": "export {};\n", "node_modules/dep/index.js": "module.exports = 1;\n" });
    await fn({
      parent,
      root,
      bin,
      rulesFile,
      install: async (after) => {
        const lines = [
          "#!/bin/sh",
          "n=1",
          `while [ -e '${log}'/$n ]; do n=$((n + 1)); done`,
          `d='${log}'/$n`,
          'mkdir "$d"',
          'printf "%s" "$0" > "$d/program"',
          'pwd -P > "$d/cwd"',
          'ls -ld . > "$d/mode"',
          'printf "%s\\n" "$@" > "$d/args"',
          'env > "$d/env"',
          'cp -R . "$d/files"',
          ...after,
          "",
        ];
        await writeFile(program, lines.join("\n"), { mode: 0o755 });
      },
      scan: async (options = {}) => {
        const digest = options.digest ?? createHash("sha256").update(await readFile(program).catch(() => "")).digest("hex");
        return runSast({
          root: options.root ?? root,
          ...(options.trackedFile === undefined ? {} : { trackedFile: options.trackedFile }),
          platform: "darwin",
          arch: "arm64",
          pathVariable: options.pathVariable ?? `${join(parent, "none")}:${bin}`,
          manifestText: JSON.stringify({ fx: { opengrepVersion: "2.2.0", opengrepSha256: { "darwin-arm64": digest } } }),
          rulesFile,
          rules: RULES,
          timeLimitMs: options.timeLimitMs ?? 60_000,
        });
      },
      calls: async () => {
        const calls: Call[] = [];
        for (const name of (await readdir(log)).sort()) {
          const text = (file: string): Promise<string> => readFile(join(log, name, file), "utf8");
          const env = (await text("env")).trimEnd().split("\n").map((line): [string, string] => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);
          calls.push({
            program: await text("program"),
            cwd: (await text("cwd")).trimEnd(),
            mode: (await text("mode")).slice(0, 10),
            args: (await text("args")).trimEnd().split("\n"),
            // The shell of the fake adds these three itself.
            env: Object.fromEntries(env.filter(([key]) => !["PWD", "SHLVL", "_"].includes(key))),
            files: await filesOf(join(log, name, "files")),
          });
        }
        return calls;
      },
    });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((problem) => problem.code);
}

/** Whether the process still runs; one that ended and waits for its parent does not. */
async function alive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
  const stat = await readFile(`/proc/${String(pid)}/stat`, "utf8").catch(() => "");
  return !/\) Z /.test(stat);
}

describe("REQ-062/S-1 runSast scans a copy of the tracked files", () => {
  it("REQ-062/S-1/AC-3 scans the canaries, then the tracked targets, and reports each finding of the tree", async () => {
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS, [{ path: "src/a.js", line: 3 }])));
      process.env["FX_SAST_PARENT_ONLY"] = "secret";
      let result;
      try {
        result = await world.scan();
      } finally {
        Reflect.deleteProperty(process.env, "FX_SAST_PARENT_ONLY");
      }
      expect(result.problems, JSON.stringify(result.problems)).toHaveLength(1);
      expect(result.problems[0]).toMatchObject({ code: "SAST_FINDING", path: "src/a.js", line: 3 });
      expect(result.problems[0]?.message).toContain(RULE);
      expect(result.files).toBe(TARGETS.length);
      expect(result.accepted).toBe(0);

      const calls = await world.calls();
      expect(calls.map((call) => call.files)).toEqual([
        { ".semgrepignore": "", [CANARY]: CANARY_TEXT },
        { ".semgrepignore": "", "src/a.js": FILES["src/a.js"], "test/b.test.js": FILES["test/b.test.js"] },
      ]);
      const temp = await realpath(tmpdir());
      for (const call of calls) {
        expect(call.program).toBe(join(world.parent, "real", "opengrep"));
        expect(call.args).toEqual(sastArgs(world.rulesFile));
        expect(call.mode).toBe("drwx------");
        expect(call.cwd.startsWith(temp + sep), call.cwd).toBe(true);
        expect(await exists(call.cwd), call.cwd).toBe(false);
        expect(Object.keys(call.env).sort()).toEqual(["HOME", "LANG", "PATH", "TMPDIR"]);
        expect(call.env).toMatchObject({ PATH: "/usr/bin:/bin", LANG: "C.UTF-8" });
        for (const key of ["HOME", "TMPDIR"]) {
          expect(call.env[key], key).not.toBe(process.env[key]);
          // Compared by name: the folder is gone, so a link on the way to it can no longer be resolved.
          expect(call.env[key]?.split(sep).at(-1), key).not.toBe(call.cwd.split(sep).at(-1));
        }
      }
      expect(calls[0]?.cwd).not.toBe(calls[1]?.cwd);
    });
  });

  it("REQ-062/S-1/AC-3 says which rules stopped at the depth limit, and stays a pass", async () => {
    await withWorld(async (world) => {
      const message = `SemgrepWarning:\n rule tmp.x.${RULE}: the interfile search stopped at depth 3 with calls beyond it, so a longer chain of calls from a source to a sink is not followed; --interfile-depth raises the depth, --interfile-depth=-1 removes the limit`;
      const whole = JSON.parse(answer(TARGETS)) as Record<string, unknown>;
      await world.install(answers(CANARY_FOUND, JSON.stringify({ ...whole, errors: [{ message }, { message }] })));
      const result = await world.scan();
      expect(result).toEqual({ problems: [], files: TARGETS.length, accepted: 0, depthLimited: [RULE] });
      expect(sastLines(result, (problem) => problem.code)).toEqual([
        `note: the search stopped at depth 3 for ${RULE}: a longer chain of calls from a source to a sink is not followed`,
        "0 problems in 2 files, 0 accepted",
      ]);
      expect(sastLines({ problems: [{ code: "SAST_FINDING", message: "x", line: 1 }], files: 2, accepted: 1 }, (problem) => problem.code)).toEqual(["SAST_FINDING", "1 problems in 2 files, 1 accepted"]);
    });
  });

  it("REQ-062/S-1/AC-3 has no problem without a finding, with a list file equal to git's list", async () => {
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      const trackedFile = join(world.parent, "tracked");
      await writeFile(trackedFile, (await run("git", ["ls-files", "--deduplicate", "-z"], world.root)).stdout);
      expect(await world.scan({ trackedFile })).toEqual({ problems: [], files: TARGETS.length, accepted: 0 });
      expect(await world.calls()).toHaveLength(2);
    });
  });

  it("REQ-062/S-1/AC-3 uses the list file alone in a worktree whose repository cannot be reached", async () => {
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      await git(["-c", "user.name=Ada", "-c", "user.email=ada@example.com", "commit", "-q", "-m", "x"], world.root);
      const tree = join(world.parent, "demo.worktrees", "REQ-010");
      await git(["worktree", "add", "-q", "--detach", tree], world.root);
      const trackedFile = join(world.parent, "tracked");
      await writeFile(trackedFile, (await run("git", ["ls-files", "--deduplicate", "-z"], tree)).stdout);
      // As in the sandbox of a request check: the `.git` of the main checkout is out of reach, the worktree and the list are not.
      await rename(join(world.root, ".git"), join(world.root, "hidden"));
      expect(await world.scan({ root: tree, trackedFile })).toEqual({ problems: [], files: TARGETS.length, accepted: 0 });
      expect(await world.calls()).toHaveLength(2);
    });
  });
});

describe("REQ-062/S-1 a scan that did not happen is never a pass", () => {
  it("REQ-062/S-1/AC-4 refuses a missing, changed or failing binary and one that misses the canary", async () => {
    await withWorld(async (world) => {
      const good = answers(CANARY_FOUND, answer(TARGETS));
      await world.install(good);
      expect(codes((await world.scan({ pathVariable: join(world.parent, "none") })).problems)).toEqual(["SAST_BINARY_MISSING"]);
      // Relative and empty entries of the path are never searched.
      expect(codes((await world.scan({ pathVariable: `:${relative(process.cwd(), world.bin)}:` })).problems)).toEqual(["SAST_BINARY_MISSING"]);
      expect(codes((await world.scan({ digest: "0".repeat(64) })).problems)).toEqual(["SAST_BINARY_MISMATCH"]);
      expect(await world.calls()).toEqual([]);

      await world.install([...good, "exit 2"]);
      expect(codes((await world.scan()).problems)).toEqual(["SAST_RUN_FAILED"]);
    });
    await withWorld(async (world) => {
      await world.install(answers(answer([CANARY]), answer(TARGETS)));
      expect(codes((await world.scan()).problems)).toEqual(["SAST_CANARY_MISSED"]);
      expect(Object.keys((await world.calls())[0]?.files ?? {})).toContain(CANARY);
      expect(await world.calls()).toHaveLength(1);
    });
  });

  it("REQ-062/S-1/AC-4 refuses a partial scan of the tree, which holds no finding", async () => {
    const whole = JSON.parse(answer(TARGETS)) as Record<string, unknown>;
    // The canary scan is whole; only the scan of the tree is not.
    const partial = async (second: string): Promise<Awaited<ReturnType<typeof runSast>>> => {
      let result: Awaited<ReturnType<typeof runSast>> | undefined;
      await withWorld(async (world) => {
        await world.install(answers(CANARY_FOUND, second));
        result = await world.scan();
        expect(await world.calls()).toHaveLength(2);
      });
      if (result === undefined) throw new Error("the scan gave no result");
      return result;
    };

    const syntax = await partial(JSON.stringify({ ...whole, errors: [{ message: "Syntax error at line src/a.js:1" }] }));
    expect(syntax.problems).toMatchObject([{ code: "SAST_SCAN_INCOMPLETE", message: "Syntax error at line src/a.js:1" }]);

    const unscanned = await partial(answer(["src/a.js"]));
    expect(unscanned.problems).toMatchObject([{ code: "SAST_SCAN_INCOMPLETE", message: "the file was not scanned", path: "test/b.test.js" }]);
  });

  it("REQ-062/S-1/AC-4 kills the whole group at the time limit, even one that ignores the polite signal", async () => {
    await withWorld(async (world) => {
      const pids = join(world.parent, "pids");
      await world.install(["trap '' TERM INT HUP", "sleep 60 &", `echo "$$ $!" > '${pids}'`, "wait"]);
      const started = Date.now();
      const result = await world.scan({ timeLimitMs: 4_000 });
      const elapsed = Date.now() - started;
      const group = (await readFile(pids, "utf8")).trim().split(" ").map(Number);
      try {
        expect(codes(result.problems)).toEqual(["SAST_TIMEOUT"]);
        expect(elapsed).toBeLessThan(30_000);
        expect(group).toHaveLength(2);
        await expect.poll(async () => Promise.all(group.map(alive)), { timeout: 5_000 }).toEqual([false, false]);
      } finally {
        for (const pid of group) if (await alive(pid)) process.kill(pid, "SIGKILL");
      }
    });

    // The limit covers the listing of the files too: this git answers only after it.
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      const slow = join(world.parent, "slow");
      await mkdir(slow);
      await writeFile(join(slow, "git"), "#!/bin/sh\nsleep 10\nexit 1\n", { mode: 0o755 });
      const path = process.env["PATH"] ?? "";
      process.env["PATH"] = `${slow}:${path}`;
      try {
        const started = Date.now();
        const { problems } = await world.scan({ timeLimitMs: 1_000 });
        expect(codes(problems)).toEqual(["SAST_TIMEOUT"]);
        expect(Date.now() - started).toBeLessThan(8_000);
      } finally {
        process.env["PATH"] = path;
      }
    });
  });

  it("REQ-062/S-1/AC-4 refuses a list of files that cannot be trusted, before any scan", async () => {
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      const refused = async (name: string, options: Parameters<World["scan"]>[0] = {}): Promise<void> => {
        const { problems } = await world.scan(options);
        expect([...new Set(codes(problems))], name).toEqual(["SAST_LIST_FAILED"]);
      };
      const listFile = async (name: string, paths: readonly string[]): Promise<string> => {
        const path = join(world.parent, name);
        await writeFile(path, paths.map((item) => `${item}\0`).join(""));
        return path;
      };

      await refused("a list without one tracked file", { trackedFile: await listFile("short", ["README.md", "src/a.js"]) });

      // Outside a repository the list file stands alone: its paths must still stay in the project.
      const plain = join(world.parent, "plain");
      await writeAll(plain, FILES);
      await writeFile(join(world.parent, "outside.js"), "export {};\n");
      await refused("a path that leaves the project", { root: plain, trackedFile: await listFile("parent", ["src/a.js", "../outside.js"]) });
      await refused("an absolute path", { root: plain, trackedFile: await listFile("absolute", [join(plain, "src/a.js")]) });
      await refused("no target", { root: plain, trackedFile: await listFile("none-listed", ["README.md"]) });
      await refused("no list at all", { root: plain });

      await symlink("a.js", join(world.root, "src", "link.js"));
      await git(["add", "src/link.js"], world.root);
      await refused("a tracked link");
      await git(["rm", "-q", "-f", "src/link.js"], world.root);

      await rm(join(world.root, "test", "b.test.js"));
      await refused("a deleted file");

      await writeAll(world.parent, { "elsewhere/b.test.js": FILES["test/b.test.js"] ?? "" });
      await rm(join(world.root, "test"), { recursive: true, force: true });
      await symlink(join(world.parent, "elsewhere"), join(world.root, "test"));
      await refused("a file reached through a linked folder");

      expect(await world.calls()).toEqual([]);
    });

    // A target that cannot be read is a problem of the run, not an error thrown out of it.
    await withWorld(async (world) => {
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      await chmod(join(world.root, "src", "a.js"), 0o000);
      const { problems } = await world.scan();
      expect(problems).toHaveLength(1);
      expect(codes(problems)).not.toContain("SAST_FINDING");
    });
  });

  it("REQ-062/S-1/AC-4 refuses a file whose text the scanner cannot read: an encoding that git converts, or UTF-16", async () => {
    await withWorld(async (world) => {
      const { root } = world;
      await world.install(answers(CANARY_FOUND, answer(TARGETS)));
      // UTF-7 leaves no NUL: only the attribute tells it.
      await writeAll(root, { ".gitattributes": "a.js working-tree-encoding=UTF-7\nb.test.js -working-tree-encoding\n" });
      const converted = await world.scan();
      expect(converted.problems.map(({ code, path }) => [code, path])).toEqual([["SAST_LIST_FAILED", "src/a.js"]]);
      expect(await world.calls()).toEqual([]);

      await rm(join(root, ".gitattributes"));
      await writeFile(join(root, "src/a.js"), Buffer.from("\uFEFFexport const a = 1;\n", "utf16le"));
      const wide = await world.scan();
      expect(wide.problems.map(({ code, path }) => [code, path])).toEqual([["SAST_LIST_FAILED", "src/a.js"]]);
    });
  });

  it("REQ-062/S-1/AC-4 fx check sast fails without the scanner and refuses a wrong usage", async () => {
    const manifest = await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8");
    expect(sastPin(manifest, "darwin", "arm64")).toEqual({ version: "2.2.0", sha256: "d7883ca87e3f6370cf3c86719ac478c688bbc91a6a959b52ed513b4e55f26618" });
    expect(sastPin(manifest, "linux", "arm64")).toEqual({ version: "2.2.0", sha256: "135a399a546e555f386dec49fd66ccd4a569245d0e304b0109974c98d97470ca" });
    const expected = "problem" in sastPin(manifest, process.platform, process.arch) ? "SAST_PLATFORM" : "SAST_BINARY_MISSING";

    await withWorld(async (world) => {
      await writeAll(world.root, { ".factory/project.yaml": "format: 1\ncomponents:\n  kernel:\n    path: packages/kernel\n" });
      const env = { PATH: join(world.parent, "none") };
      const text = await fx(["check", "sast"], world.root, env);
      expect(text.code, text.stdout + text.stderr).toBe(1);
      const rows = text.stdout.split("\n");
      expect(rows).toHaveLength(3);
      expect(rows[0]?.startsWith(`${expected} `), text.stdout).toBe(true);
      expect(rows.slice(1)).toEqual(["1 problems in 0 files, 0 accepted", ""]);

      const json = await fx(["check", "sast", "--json"], world.root, env);
      expect(json.code, json.stdout + json.stderr).toBe(1);
      const report = JSON.parse(json.stdout) as { readonly problems: readonly { readonly code: string }[] };
      expect(codes(report.problems)).toEqual([expected]);
      expect(report).toMatchObject({ files: 0, accepted: 0 });

      for (const args of [["extra"], ["--tracked"]]) expect((await fx(["check", "sast", ...args], world.root, env)).code, args.join(" ")).toBe(2);
      expect((await fx(["check", "sast"], world.parent, env)).code).toBe(2);
      expect((await fx(["check"], world.root, env)).stderr).toContain("fx check sast");
    });
  });
});

describe("REQ-062/S-2 runSast reads the baseline of the project", () => {
  const BASELINE_FILE = ".factory/security/sast-baseline.yaml";
  const ENTRY = { rule: RULE, path: "src/a.js", text: "start(one, two);", count: 1, reason: "Both values are constants." };
  const BASELINE = JSON.stringify({ format: 1, accept: [ENTRY] });
  // The same call twice, each on two indented lines.
  const SOURCE = "export function go(start, one, two) {\n  start(one,\n    two);\n  start(one,\n    two);\n}\n";
  const [FIRST, SECOND] = [{ path: "src/a.js", line: 2, endLine: 3 }, { path: "src/a.js", line: 4, endLine: 5 }];

  /** Scans, in a world of its own, `source` as `src/a.js`, for which the fake reports `hits`; `after` are more shell lines of the fake. */
  async function scanned(source: string, hits: readonly Hit[], options: { baseline?: string; canary?: string; after?: (root: string) => string[] } = {}): Promise<Awaited<ReturnType<typeof runSast>>> {
    let result: Awaited<ReturnType<typeof runSast>> | undefined;
    await withWorld(async (world) => {
      await writeAll(world.root, { "src/a.js": source, [BASELINE_FILE]: options.baseline ?? BASELINE });
      await git(["add", "src/a.js", BASELINE_FILE], world.root);
      await world.install([...answers(options.canary ?? CANARY_FOUND, answer(TARGETS, hits)), ...(options.after?.(world.root) ?? [])]);
      result = await world.scan();
    });
    if (result === undefined) throw new Error("the scan gave no result");
    return result;
  }

  it("REQ-062/S-2/AC-4 accepts a finding of two lines whose text the baseline holds", async () => {
    expect(await scanned(SOURCE, [FIRST])).toEqual({ problems: [], files: TARGETS.length, accepted: 1 });
  });

  it("REQ-062/S-2/AC-4 takes the text from the copy it scanned, not from a file changed during the scan", async () => {
    const after = (root: string): string[] => [`[ "$n" = 1 ] || echo 'export {};' > '${root}/src/a.js'`];
    expect(await scanned(SOURCE, [FIRST], { after })).toEqual({ problems: [], files: TARGETS.length, accepted: 1 });
  });

  it("REQ-062/S-2/AC-4 refuses a second place with the same text and a change of the second line", async () => {
    const twice = await scanned(SOURCE, [FIRST, SECOND]);
    expect(codes(twice.problems)).toEqual(["SAST_BASELINE_COUNT"]);
    expect(twice.accepted).toBe(0);

    const changed = await scanned(SOURCE.replace("two);", "one);"), [FIRST]);
    expect(codes(changed.problems).sort()).toEqual(["SAST_BASELINE_STALE", "SAST_FINDING"]);
    expect(changed.problems.find((problem) => problem.code === "SAST_FINDING")).toMatchObject({ path: "src/a.js", line: 2 });
    expect(changed.accepted).toBe(0);
  });

  it("REQ-062/S-2/AC-4 keeps a refusal of the scan alone, whatever the baseline holds", async () => {
    // Control: the malformed file is refused by a scan that is whole.
    const malformed = JSON.stringify({ format: 2, accept: [ENTRY] });
    expect(codes((await scanned(SOURCE, [FIRST], { baseline: malformed })).problems).sort()).toEqual(["SAST_BASELINE_INVALID", "SAST_FINDING"]);
    for (const baseline of [BASELINE, malformed]) {
      const { problems, accepted } = await scanned(SOURCE, [FIRST], { baseline, canary: answer([CANARY]) });
      expect(codes(problems)).toEqual(["SAST_CANARY_MISSED"]);
      expect(accepted).toBe(0);
    }
  });
});
