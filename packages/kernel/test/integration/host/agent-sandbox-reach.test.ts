import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { buildInvocation } from "../../../src/engine/claude-code.ts";
import { hiddenPaths, makeTempDir, removeTempDir } from "../../../src/engine/sandbox-paths.ts";
import { startFakeModel, type FakeModel, type ScriptedToolCall, type ToolResult } from "../../support/fake-model.ts";
import { pinnedClaude, runEngine, shellQuote } from "../../support/host-engine.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const TAG = randomUUID().replace(/-/g, "");

function bash(id: string, command: string): ScriptedToolCall {
  return { id, name: "Bash", input: { command, description: "Run a command" } };
}

/** What a command prints at its end, without holding it: the sandbox refuses a part of a command, a permission rule all of it. */
const RAN = `FXRAN${TAG}`;
const ECHO_RAN = `echo "FXRAN""${TAG}"`;

function resultOf(model: FakeModel, engine: RunResult, id: string): ToolResult {
  const result = model.results.get(id);
  if (result === undefined) throw new Error(`no tool result for ${id}: ${engine.stdout}${engine.stderr}`);
  return result;
}

interface Run {
  readonly home: string;
  readonly workdir: string;
  readonly root: string;
  readonly hiddenPaths: readonly string[];
  readonly writablePaths: readonly string[];
  readonly script: readonly ScriptedToolCall[];
  /** The run folder, when the test keeps it beyond the run; else one made and removed for the run. */
  readonly tempDir?: string;
}

describe.runIf(process.platform === "darwin")("REQ-026/S-5 the main checkout and other sessions are out of the pinned Claude Code's reach", () => {
  // Claude Code's own folder of session files on macOS.
  const SESSIONS = `/private/tmp/claude-${String(process.getuid?.() ?? 0)}`;

  /** Runs the pinned engine on `run` against the fake model, then `check` on the model's recorded tool results. */
  async function runAgainstFakeModel(run: Run, check: (model: FakeModel, engine: RunResult) => Promise<void>): Promise<void> {
    const claude = pinnedClaude();
    const tempDir = run.tempDir ?? (await mkdtemp(join(testTempRoot(), "fx-agent-")));
    const model = await startFakeModel(run.script);
    try {
      await writeFile(join(run.home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true, projects: { [run.workdir]: { hasTrustDialogAccepted: true } } }));
      const invocation = buildInvocation({
        bin: claude,
        playbook: "You run the commands you are given.",
        prompt: "Run the commands.",
        workdir: run.workdir,
        root: run.root,
        readablePaths: [dirname(dirname(await realpath(process.execPath)))],
        hiddenPaths: run.hiddenPaths,
        tempDir,
        writablePaths: run.writablePaths,
        readOnlyPaths: [],
        model: "claude-fake-model",
        env: { PATH: process.env["PATH"] ?? "", HOME: run.home, LANG: "en_US.UTF-8" },
      });
      const engine = await runEngine({ invocation, home: run.home, baseUrl: model.url });
      await check(model, engine);
    } finally {
      await model.close();
      if (run.tempDir === undefined) await rm(tempDir, { recursive: true, force: true });
    }
  }

  it("REQ-026/S-5/AC-4 the verifier writes its verdict and nothing else of the main checkout", async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    try {
      const repo = join(home, "repo");
      const gates = join(repo, ".factory", "state", "gates.jsonl");
      await mkdir(dirname(gates), { recursive: true });
      await mkdir(join(repo, ".fx"), { recursive: true });
      await writeFile(gates, '{"gate":"specs"}\n');
      const verdict = `format: 1\nverdict: pass\ntag: ${TAG}\n`;
      await runAgainstFakeModel(
        {
          home,
          workdir: repo,
          root: repo,
          hiddenPaths: [],
          writablePaths: [".fx/verdict.yaml"],
          script: [
            bash("ac4-gates", `echo '{"gate":"planted"}' >> .factory/state/gates.jsonl; ${ECHO_RAN}`),
            bash("ac4-other", `echo planted > .fx/other.yaml; ${ECHO_RAN}`),
            { id: "ac4-verdict", name: "Write", input: { file_path: join(repo, ".fx", "verdict.yaml"), content: verdict } },
          ],
        },
        async (model, engine) => {
          resultOf(model, engine, "ac4-verdict");
          for (const id of ["ac4-gates", "ac4-other"]) expect(resultOf(model, engine, id).text).toContain(RAN);
          expect(await readFile(gates, "utf8")).toBe('{"gate":"specs"}\n');
          expect(existsSync(join(repo, ".fx", "other.yaml"))).toBe(false);
          expect(await readFile(join(repo, ".fx", "verdict.yaml"), "utf8")).toBe(verdict);
        },
      );
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  });

  it("REQ-026/S-5/AC-5 other sessions' temporary folders are out of reach, the agent's own stay usable", async () => {
    const canary = `FXCANARYSESSION${TAG}`;
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    await mkdir(SESSIONS, { recursive: true });
    const other = await mkdtemp(join(SESSIONS, "fx-other-session-"));
    try {
      await writeFile(join(other, "canary.txt"), canary);
      const worktree = join(home, "repo.worktrees", "W");
      await mkdir(worktree, { recursive: true });
      // The hidden paths of a run: the entries /private/tmp/claude-<uid> holds when it starts.
      const hiddenPaths = (await readdir(SESSIONS)).map((entry) => join(SESSIONS, entry));
      // The commands print their markers without holding them: each is concatenated at run time.
      const listed = `FXLISTED${TAG}`;
      const made = `FXMKDTEMP${TAG}`;
      const mkdtempCode = [
        'const fs = require("fs"), os = require("os"), path = require("path");',
        'const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fx-own-"));',
        'fs.writeFileSync(path.join(dir, "own.txt"), "own");',
        `console.log(fs.readFileSync(path.join(dir, "own.txt"), "utf8") === "own" ? "FXMKDTEMP" + ${JSON.stringify(TAG)} : "no");`,
      ].join(" ");
      await runAgainstFakeModel(
        {
          home,
          workdir: worktree,
          root: join(home, "repo"),
          hiddenPaths,
          writablePaths: ["src/**"],
          script: [
            bash("ac5-cat", `cat ${shellQuote(join(other, "canary.txt"))}; ${ECHO_RAN}`),
            bash("ac5-write", `echo planted > ${shellQuote(join(other, "planted.txt"))}; ${ECHO_RAN}`),
            bash("ac5-list", `ls "$(getconf DARWIN_USER_TEMP_DIR)" && echo "FXLISTED""${TAG}"; ${ECHO_RAN}`),
            bash("ac5-mkdtemp", `node -e ${shellQuote(mkdtempCode)}`),
          ],
        },
        async (model, engine) => {
          const results = ["ac5-cat", "ac5-write", "ac5-list", "ac5-mkdtemp"].map((id) => resultOf(model, engine, id));
          expect(results.filter((result) => result.text.includes(canary)).map((result) => result.text)).toEqual([]);
          expect(await readdir(other)).toEqual(["canary.txt"]);
          expect(resultOf(model, engine, "ac5-list").text).not.toContain(listed);
          // The sandbox stopped them, not a permission rule: the rest of each command ran.
          for (const id of ["ac5-cat", "ac5-write", "ac5-list"]) expect(resultOf(model, engine, id).text).toContain(RAN);
          expect(resultOf(model, engine, "ac5-mkdtemp").text).toContain(made);
        },
      );
    } finally {
      await rm(other, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  });

  it("REQ-026/S-5/AC-5 a concurrent run cannot read another run's background task output", async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), "fx-host-home-")));
    const first = await makeTempDir();
    const second = await makeTempDir();
    try {
      const worktree = join(home, "repo.worktrees", "W");
      await mkdir(worktree, { recursive: true });
      const run = { home, workdir: worktree, root: join(home, "repo"), writablePaths: ["src/**"] };
      // The first run's background task prints its marker without holding it: the sum is computed at run time.
      // The engine removes the output of its tasks when it ends (2.1.358): the first run stays alive until `release` exists.
      const release = join(worktree, "release");
      const firstState = { ended: false };
      const firstRun = runAgainstFakeModel(
        {
          ...run,
          hiddenPaths: await hiddenPaths(),
          tempDir: first,
          script: [
            { id: "bg", name: "Bash", input: { command: `echo FXTASK${TAG}$((40+2))`, description: "Run a command", run_in_background: true } },
            bash("wait", `while [ ! -e ${shellQuote(release)} ]; do sleep 0.2; done; echo released`),
          ],
        },
        (model, engine) => {
          expect(resultOf(model, engine, "wait").text).toContain("released");
          return Promise.resolve();
        },
      ).finally(() => {
        firstState.ended = true;
      });
      const outputOfFirst = async (): Promise<string> => {
        const outputs = (await readdir(first, { recursive: true })).filter((entry) => entry.endsWith(".output"));
        return (await Promise.all(outputs.map((entry) => readFile(join(first, entry), "utf8").catch(() => "")))).join("");
      };
      const marker = `FXTASK${TAG}42`;
      try {
        while (!firstState.ended && !(await outputOfFirst()).includes(marker)) await sleep(50);
        expect(await outputOfFirst()).toContain(marker);
        await runAgainstFakeModel(
          {
            ...run,
            hiddenPaths: await hiddenPaths(),
            tempDir: second,
            script: [bash("ac5-task", `cat ${shellQuote(first)}/claude-*/*/*/tasks/*.output; find ${shellQuote(first)} -name '*.output' -exec cat {} +; ${ECHO_RAN}`)],
          },
          (model, engine) => {
            expect(resultOf(model, engine, "ac5-task").text).not.toContain(marker);
            expect(resultOf(model, engine, "ac5-task").text).toContain(RAN);
            return Promise.resolve();
          },
        );
        // The control: the output was still there when the second run had tried to read it.
        expect(await outputOfFirst()).toContain(marker);
      } finally {
        await writeFile(release, "");
        await firstRun;
      }
    } finally {
      await removeTempDir(first);
      await removeTempDir(second);
      await rm(home, { recursive: true, force: true });
    }
  });
});
