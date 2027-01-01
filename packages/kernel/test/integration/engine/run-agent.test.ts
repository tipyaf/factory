import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { secretFingerprint } from "../../../src/check/secrets.ts";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { nextRunId } from "../../../src/measure/record.ts";
import { quote } from "../../../src/story/prompts.ts";
import { ALLOW_FILE, GITHUB_SECRET, MALFORMED_ALLOW, NPM_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { removeSessionFolders } from "../../support/locked-folders.ts";
import { FIXTURES, fakeClaude, git, jsonLines, PROJECT_FILES, STEPS, SUCCESS_OUTPUT, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const INPUT = {
  agent: "test-author",
  playbook: "You write tests.",
  prompt: "Write the tests.",
  writablePaths: ["packages/kernel/test/**"],
  readOnlyPaths: [],
  target: TARGET,
  step: "red",
  attempt: 1,
};

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE", "FX_CONTEXT_KILL_GRACE_MS", "GH_TOKEN"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

describe("REQ-004/S-2 run an agent through headless Claude Code", () => {
  it("REQ-004/S-2/AC-3 saves the raw output and records the run", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{ write: { "packages/kernel/test/unit/a.test.ts": "// a\n" } }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, exitCode: 0, status: "success" });
      if (!result.ok) return;
      expect(result.runId).toMatch(/^run-\d{8}T\d{9}Z-\d{4}$/);
      const raw = await readFile(join(root, ".factory", "state", "raw", `${result.runId}.jsonl`), "utf8");
      expect(raw).toBe(await readFile(SUCCESS_OUTPUT, "utf8"));
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toEqual([
        expect.objectContaining({ run_id: result.runId, agent: "test-author", step: "red", attempt: 1, target: TARGET, raw_ref: `.factory/state/raw/${result.runId}.jsonl` }),
      ]);
      expect(await fake.prompts()).toEqual(["Write the tests."]);
      const [call] = (await fake.calls()).filter((item) => "prompt" in item);
      expect(call?.["cwd"]).toBe(await import("node:fs/promises").then((fs) => fs.realpath(root)));
      expect(await readFile(join(root, "packages/kernel/test/unit/a.test.ts"), "utf8")).toBe("// a\n");
    });
  });

  it("REQ-025/S-2/AC-5 a refused agent run records its reason in runs.jsonl", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{ output: join(FIXTURES, "usage-limit-2.1.307.jsonl") }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "error" });
      const last = (await jsonLines(root, ".factory/state/runs.jsonl")).at(-1);
      expect(last?.["status"]).toBe("error");
      expect(last?.["reason"]).toEqual({ code: "usage_limit_reached", message: "You've hit your session limit · resets 12:50am (Europe/Paris)" });
    });
  });

  it("REQ-025/S-2/AC-6 a failed run whose last text holds a secret records none of it", async () => {
    await withStoryRepo(async ({ root }) => {
      const [start, end] = [GITHUB_SECRET.slice(0, 20), GITHUB_SECRET.slice(20)];
      const held = [`the push failed with ${GITHUB_SECRET}`, `denied ${start}\u001b[0m${end}`, `denied ${start}\r\n${end}`, `${"x ".repeat(145)}${GITHUB_SECRET}`];
      const failed = (result: string): FakeRun => ({ stream: [{ line: INIT }, { line: JSON.stringify({ ...JSON.parse(RESULT), is_error: true, terminal_reason: "max_turns", result }) }] });
      const fake = await fakeClaude(join(root, "..", "fake"), [...held, "Read /Users/jane.doe/Dev/app/docs/a.md, then run /login"].map(failed));
      Object.assign(process.env, fake.env);
      for (let run = 0; run <= held.length; run += 1) expect(await runAgentOnce({ ...INPUT, root, workdir: root })).toMatchObject({ ok: true, status: "error" });
      const records = await jsonLines(root, RUNS);
      expect(records.map((record) => record["reason"])).toEqual([
        ...held.map(() => ({ code: "max_turns", message: "[not shown: it holds a secret]" })),
        { code: "max_turns", message: "Read a.md, then run /login" },
      ]);
      expect(await readFile(join(root, RUNS), "utf8")).not.toContain(start.slice(0, 8));
    });
  });

  it("REQ-004/S-2/AC-4 another Claude Code version stops before the run", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{}], "9.9.9");
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.problems.map((item) => item.code)).toEqual(["ENGINE_VERSION_MISMATCH"]);
      expect(result.problems[0]?.message).toContain("9.9.9");
      expect(await fake.prompts()).toEqual([]);
      expect(await jsonLines(root, ".factory/state/runs.jsonl")).toEqual([]);
    });
  });
});

const OTHER_NPM = ["npm", "x7Y8".repeat(9)].join("_");

describe("REQ-057/S-1 no secret reaches the engine", () => {
  it("REQ-057/S-1/AC-5 masks the prompt and the playbook and records one alert per distinct finding", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env, { GH_TOKEN: PLAIN_VALUE });
      const input = { ...INPUT, prompt: `Use ${PLAIN_VALUE}, then ${PLAIN_VALUE} again.\n${quote("a.md", `see ${PLAIN_VALUE}`)}`, playbook: `Publish with ${NPM_SECRET}.\nOr ${OTHER_NPM} and ${NPM_SECRET}.` };
      const result = await runAgentOnce({ ...input, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });

      expect(await fake.prompts()).toEqual([`Use [masked:GH_TOKEN], then [masked:GH_TOKEN] again.\n${quote("a.md", "see [masked:GH_TOKEN]")}`]);
      const [call] = (await fake.calls()).filter((item) => "prompt" in item);
      expect(call?.["args"]).toContain("Publish with [masked:npm-token].\nOr [masked:npm-token] and [masked:npm-token].");

      const alerts = (await jsonLines(root, STEPS)).filter((record) => record["alert"] === "secret_in_prompt");
      const shared = { level: "L0", target: TARGET, step: "alert", alert: "secret_in_prompt", agent: "test-author", run_step: "red" };
      expect(alerts.map((record) => ({ ...record, at: "" }))).toEqual([
        { ...shared, at: "", detail: "prompt: GH_TOKEN, line 1" },
        { ...shared, at: "", detail: "playbook: npm-token, line 1" },
        { ...shared, at: "", detail: "playbook: npm-token, line 2" },
      ]);
      for (const record of alerts) expect(Date.parse(String(record["at"]))).toBeLessThanOrEqual(Number(call?.["at"]));
      const written = JSON.stringify([await fake.calls(), await jsonLines(root, STEPS)]);
      for (const secret of [PLAIN_VALUE, NPM_SECRET, OTHER_NPM]) {
        for (const trace of [secret, fingerprintText(secret), secretFingerprint(secret)]) expect(written).not.toContain(trace);
      }
    });
  });

  it("REQ-057/S-1/AC-5 a malformed allow file refuses the run and starts no engine", async () => {
    await withStoryRepo(async ({ root }) => {
      await mkdir(dirname(join(root, ALLOW_FILE)), { recursive: true });
      await writeFile(join(root, ALLOW_FILE), MALFORMED_ALLOW);
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgentOnce({ ...INPUT, root, workdir: root });
      expect(result.ok ? [] : result.problems.map((item) => item.code)).toEqual(["SECRET_ALLOW_INVALID"]);
      expect(await fake.prompts()).toEqual([]);
    });
  });
});

/** Git arguments with which an agent removes the git-ignored raw folder during its run. */
const CLEAN_RAW = ["clean", "-fdxq", ".factory/state/raw"];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The raw output name of a run made `days` days ago. */
function rawName(days: number): string {
  return `${nextRunId(new Date(Date.now() - days * DAY_MS).toISOString(), undefined)}.jsonl`;
}

async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

/** Makes a folder of mode `0755` holding `names`, whatever the umask. */
async function openFolder(path: string, names: readonly string[]): Promise<void> {
  await mkdir(path, { recursive: true });
  await chmod(path, 0o755);
  for (const name of names) await writeFile(join(path, name), "kept\n");
}

/** Runs an agent and expects the refusal of the raw folder, with no engine started. */
async function expectRawDirRefused(root: string): Promise<void> {
  const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
  Object.assign(process.env, fake.env);
  const result = await runAgent({ ...INPUT, root, workdir: root });
  expect(result.ok ? [] : result.problems.map((item) => item.code)).toEqual(["RAW_DIR_UNSAFE"]);
  expect(await fake.prompts()).toEqual([]);
}

describe("REQ-057/S-4 raw engine outputs are private and pruned", () => {
  it("REQ-057/S-4/AC-2 closes the raw folder and deletes the expired output before the engine starts", async () => {
    await withStoryRepo(async ({ root }) => {
      const state = join(root, ".factory", "state");
      const raw = join(state, "raw");
      const [old, recent] = [rawName(31), rawName(1)];
      await openFolder(raw, [old, recent, "notes.txt"]);
      await chmod(state, 0o755);
      const fake = await fakeClaude(join(root, "..", "fake"), [{ inspect: raw }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });
      if (!result.ok) return;

      const seen = (await fake.calls()).find((call) => "inspected" in call);
      expect(seen?.["mode"]).toBe(0o700);
      expect(seen?.["names"]).not.toContain(old);
      expect(await modeOf(raw)).toBe(0o700);
      expect(await modeOf(state)).toBe(0o755);
      expect((await readdir(raw)).sort()).toEqual([recent, "notes.txt", `${result.runId}.jsonl`].sort());
      expect(await readFile(join(raw, `${result.runId}.jsonl`), "utf8")).toBe(await readFile(SUCCESS_OUTPUT, "utf8"));

      const linked = join(root, "..", "linked");
      await openFolder(linked, []);
      const linking = await fakeClaude(join(root, "..", "fake-link"), [{ git: [CLEAN_RAW], symlinks: { ".factory/state/raw": linked } }]);
      Object.assign(process.env, linking.env);
      const diverted = await runAgent({ ...INPUT, root, workdir: root });
      expect(await linking.prompts()).toHaveLength(1);
      expect(await readdir(linked)).toEqual([]);
      expect(diverted.ok ? [] : diverted.problems.map((item) => item.code)).toEqual(["RAW_DIR_UNSAFE"]);
    });
  });

  it("REQ-057/S-4/AC-2 makes a missing raw folder with mode 0700 before the engine starts", async () => {
    await withStoryRepo(async ({ root }) => {
      const raw = join(root, ".factory", "state", "raw");
      await rm(raw, { recursive: true, force: true });
      const fake = await fakeClaude(join(root, "..", "fake"), [{ inspect: raw, git: [CLEAN_RAW] }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });
      if (!result.ok) return;
      const seen = (await fake.calls()).find((call) => "inspected" in call);
      expect(seen?.["mode"]).toBe(0o700);
      expect(await readdir(raw)).toEqual([`${result.runId}.jsonl`]);
      expect(await modeOf(raw)).toBe(0o700);
    });
  });

  it("REQ-057/S-4/AC-2 keeps a folder and a link that carry the name of an expired output", async () => {
    await withStoryRepo(async ({ root }) => {
      const raw = join(root, ".factory", "state", "raw");
      const outside = join(root, "..", "outside.jsonl");
      const [old, folder, link] = [rawName(31), rawName(32), rawName(33)];
      await openFolder(raw, [old]);
      await mkdir(join(raw, folder));
      await writeFile(outside, "kept\n");
      await symlink(outside, join(raw, link));
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });
      if (!result.ok) return;
      expect((await readdir(raw)).sort()).toEqual([folder, link, `${result.runId}.jsonl`].sort());
      expect(await readFile(outside, "utf8")).toBe("kept\n");
    });
  });

  it("REQ-057/S-4/AC-3 a raw folder that is a link starts no engine and leaves the linked folder alone", async () => {
    await withStoryRepo(async ({ root }) => {
      const raw = join(root, ".factory", "state", "raw");
      const linked = join(root, "..", "linked");
      const old = rawName(31);
      await openFolder(linked, [old]);
      await rm(raw, { recursive: true, force: true });
      await symlink(linked, raw, "dir");
      await expectRawDirRefused(root);
      expect(await readdir(linked)).toEqual([old]);
      expect(await modeOf(linked)).toBe(0o755);
    });
  });

  it("REQ-057/S-4/AC-3 a raw path that is a plain file starts no engine", async () => {
    await withStoryRepo(async ({ root }) => {
      const raw = join(root, ".factory", "state", "raw");
      await rm(raw, { recursive: true, force: true });
      await writeFile(raw, "kept\n");
      await expectRawDirRefused(root);
      expect(await readFile(raw, "utf8")).toBe("kept\n");
    });
  });

  it("REQ-057/S-4/AC-3 a state folder that is a link starts no engine and leaves its raw folder alone", async () => {
    await withStoryRepo(async ({ root }) => {
      const state = join(root, ".factory", "state");
      const linked = join(root, "..", "linked-state");
      const old = rawName(31);
      await rename(state, linked);
      await symlink(linked, state, "dir");
      await openFolder(join(linked, "raw"), [old]);
      await expectRawDirRefused(root);
      expect(await readdir(join(linked, "raw"))).toEqual([old]);
      expect(await modeOf(join(linked, "raw"))).toBe(0o755);
    });
  });
});

const PROJECT_FILE = ".factory/project.yaml";
const RUNS = ".factory/state/runs.jsonl";

const INIT = JSON.stringify({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5", claude_code_version: "2.1.307", tools: [] });
const TURN = JSON.stringify({
  type: "assistant",
  message: { id: "m1", model: "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: "OK" }], usage: { input_tokens: 2, output_tokens: 10 }, stop_reason: null },
  parent_tool_use_id: null,
  session_id: "s-1",
});
const RESULT = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 1500,
  num_turns: 1,
  total_cost_usd: 0.5,
  session_id: "s-1",
  modelUsage: { "claude-opus-5-5": { inputTokens: 2, outputTokens: 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } },
});

/** Writes `runner` in the project file of the main checkout, and the widest limits in the one of a story worktree, which is returned. */
async function limitedWorktree(repo: StoryRepo, runner: string): Promise<string> {
  const worktree = join(repo.worktrees, "REQ-010-S-1");
  await git(["worktree", "add", "-q", "-b", "fx/REQ-010/S-1", worktree], repo.root);
  const project = PROJECT_FILES[PROJECT_FILE] ?? "";
  await writeFile(join(repo.root, PROJECT_FILE), `${project}runner: ${runner}\n`);
  await writeFile(join(worktree, PROJECT_FILE), `${project}runner: { time_minutes: 1440, output_mb: 100 }\n`);
  return worktree;
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs one fake engine to its limit and expects the refusal `code`; returns the line of the run, its raw output and the fake's log. */
async function expectStopped(runner: string, run: FakeRun, code: string): Promise<{ record: Record<string, unknown>; raw: string; log: Record<string, unknown>[] }> {
  return withStoryRepo(async (repo) => {
    const workdir = await limitedWorktree(repo, runner);
    const fake = await fakeClaude(join(repo.root, "..", "fake"), [run]);
    Object.assign(process.env, fake.env);
    const result = await runAgentOnce({ ...INPUT, root: repo.root, workdir });
    const log = await fake.calls();
    const pid = Number(log.find((call) => "prompt" in call)?.["pid"]);
    expect(pid).toBeGreaterThan(0);
    expect(running(pid)).toBe(false);
    expect(result.ok ? [] : result.problems.map((item) => item.code)).toEqual([code]);
    expect(await fake.prompts()).toHaveLength(1);
    const records = await jsonLines(repo.root, RUNS);
    expect(records).toHaveLength(1);
    const record = records[0] ?? {};
    expect(record["status"]).toBe("incomplete");
    expect(record["reason"]).toMatchObject({ code });
    return { record, raw: await readFile(join(repo.root, String(record["raw_ref"])), "utf8"), log };
  });
}

describe("REQ-061/S-1 a run over a limit", () => {
  it("REQ-061/S-1/AC-4 ends, records and refuses a run over the time or the output limit of the main checkout", async () => {
    process.env["FX_CONTEXT_KILL_GRACE_MS"] = "300";
    const late = await expectStopped("{ time_minutes: 0.05 }", { stream: [{ line: INIT }, { line: TURN }], ignoreTerm: true, linger: 15_000 }, "RUN_TIME_LIMIT");
    expect(late.log.some((call) => call["signal"] === "SIGTERM")).toBe(true);
    expect(late.raw).toBe(`${INIT}\n${TURN}\n`);
    expect(late.record["cost_reported"]).toBeNull();
    expect(late.record["tokens"]).toMatchObject({ input: 2, output: 10 });

    const loud = await expectStopped("{ output_mb: 0.001 }", { stream: [{ line: INIT }, { line: RESULT }, { line: "x".repeat(5000), delayMs: 300 }], linger: 15_000 }, "RUN_OUTPUT_LIMIT");
    expect(loud.raw.startsWith(`${INIT}\n${RESULT}\n`)).toBe(true);
    expect(Buffer.byteLength(loud.raw)).toBeLessThanOrEqual(1048);
    expect(loud.record["cost_reported"]).toBe(0.5);
  });

  it("REQ-061/S-1/AC-4 starts no run when the version never comes or the runner block is wrong", async () => {
    await withStoryRepo(async (repo) => {
      const workdir = await limitedWorktree(repo, "{ time_minutes: 0.02 }");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      const silent = join(repo.root, "..", "silent-claude");
      await writeFile(silent, `#!/bin/sh\ncase "$*" in *--version*) exec sleep 10 ;; esac\nexec "${String(fake.env["FX_CLAUDE_BIN"])}" "$@"\n`, { mode: 0o755 });
      Object.assign(process.env, fake.env, { FX_CLAUDE_BIN: silent });
      const mute = await runAgentOnce({ ...INPUT, root: repo.root, workdir });
      expect(mute.ok ? [] : mute.problems.map((item) => item.code)).toEqual(["ENGINE_VERSION_TIMEOUT"]);

      await writeFile(join(repo.root, PROJECT_FILE), `${PROJECT_FILES[PROJECT_FILE] ?? ""}runner: { time_minute: 1 }\n`);
      Object.assign(process.env, fake.env);
      const wrong = await runAgentOnce({ ...INPUT, root: repo.root, workdir });
      expect(wrong.ok ? [] : wrong.problems.map((item) => item.code)).toEqual(["RUNNER_CONFIG_INVALID"]);

      expect(await fake.prompts()).toEqual([]);
      expect(await jsonLines(repo.root, RUNS)).toEqual([]);
    });
  });
});

async function storyWorktree(repo: StoryRepo): Promise<string> {
  const worktree = join(repo.worktrees, "REQ-010-S-1");
  await git(["worktree", "add", "-q", "-b", "fx/REQ-010/S-1", worktree], repo.root);
  return worktree;
}

/** Writes the runner of one agent in the project file of a checkout. */
async function setRunner(folder: string, agent: string, kind: string): Promise<void> {
  await writeFile(join(folder, PROJECT_FILE), `${PROJECT_FILES[PROJECT_FILE] ?? ""}agents:\n  ${agent}: { runner: ${kind} }\n`);
}

/** Runs the test author once in the worktree; returns its problem codes, none when it ran. */
async function runCodes(repo: StoryRepo, workdir: string): Promise<string[]> {
  const result = await runAgentOnce({ ...INPUT, root: repo.root, workdir });
  return result.ok ? [] : result.problems.map((item) => item.code);
}

describe("REQ-061/S-2 the way an agent starts", () => {
  it("REQ-061/S-2/AC-4 canary: a container run is refused and never started directly, whatever the worktree says", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);

      await setRunner(repo.root, "test-author", "container");
      await setRunner(worktree, "test-author", "direct");
      const refused = await runCodes(repo, worktree);
      expect(refused.some((code) => code.startsWith("CONTAINER_")), refused.join(", ")).toBe(true);
      expect(await fake.prompts()).toEqual([]);

      // The control: this engine does start, and the worktree's own setting is not read.
      await setRunner(repo.root, "test-author", "direct");
      await setRunner(worktree, "test-author", "container");
      const result = await runAgentOnce({ ...INPUT, root: repo.root, workdir: worktree });
      expect(result).toMatchObject({ ok: true, status: "success" });
      expect(await fake.prompts()).toHaveLength(1);
    });
  });

  it("REQ-061/S-2/AC-4 starts no engine with a verifier in a container or no project file in the main checkout", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await storyWorktree(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);

      await setRunner(repo.root, "verifier", "container");
      expect(await runCodes(repo, worktree)).toEqual(["AGENT_RUNNER_VERIFIER"]);

      await rm(join(repo.root, PROJECT_FILE));
      expect(await runCodes(repo, worktree)).toEqual(["PROJECT_UNREADABLE"]);
      expect(await fake.prompts()).toEqual([]);
    });
  });
});

const LIVE_KEYS = ["format", "name", "target", "step", "agent", "runner", "started_at", "time_limit_ms", "pid", "process_start"];

/** Runs one fake engine; returns the live files read by `onStart`, by name, and the names left once the run has returned. */
async function liveFiles(run: FakeRun): Promise<{ readonly during: Readonly<Record<string, string>>; readonly after: readonly string[] }> {
  return withStoryRepo(async ({ root }) => {
    const live = join(root, ".fx", "live");
    const fake = await fakeClaude(join(root, "..", "fake"), [run]);
    Object.assign(process.env, fake.env);
    const during: Record<string, string> = {};
    const onStart = (): void => {
      if (!existsSync(live)) return;
      for (const name of readdirSync(live)) during[name] = readFileSync(join(live, name), "utf8");
    };
    await runAgentOnce({ ...INPUT, root, workdir: root }, { onStart });
    expect(await fake.prompts()).toHaveLength(1);
    return { during, after: existsSync(live) ? await readdir(live) : [] };
  });
}

describe("REQ-061/S-2 the live file of a run", () => {
  it("REQ-061/S-2/AC-5 is there with the facts of the run while it lasts, and gone after it", async () => {
    const { during, after } = await liveFiles({});
    const files = Object.entries(during);
    expect(files).toHaveLength(1);
    const [file, text] = files[0] ?? ["", ""];
    expect(file).toMatch(/^fx-[0-9a-f]{12}-\d{8}t\d{9}z-[0-9a-f]{8}\.json$/);
    const live = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(live).sort()).toEqual([...LIVE_KEYS].sort());
    expect(live).toMatchObject({ format: 1, name: file.slice(0, -".json".length), target: TARGET, step: "red", agent: "test-author", runner: "direct", time_limit_ms: 2_700_000, pid: process.pid });
    expect(after).toEqual([]);
  });

  it("REQ-061/S-2/AC-5 is gone after a run whose engine exits with code 1", async () => {
    const { during, after } = await liveFiles({ exit: 1 });
    expect(Object.keys(during)).toHaveLength(1);
    expect(after).toEqual([]);
  });
});

describe("REQ-071/S-1 a run folder that cannot be removed", () => {
  it("REQ-071/S-1/AC-5 keeps the result and the record of the session, with one warning", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{ closedFolder: "closed" }]);
      Object.assign(process.env, fake.env);
      let printed = "";
      const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
        printed += String(chunk);
        return true;
      });
      try {
        const result = await runAgentOnce({ ...INPUT, root, workdir: root });
        expect(result).toMatchObject({ ok: true, status: "success" });
      } finally {
        stderr.mockRestore();
        await removeSessionFolders(fake);
      }
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toHaveLength(1);
      expect(runs[0]?.["cost_reported"]).toBeGreaterThan(0);
      expect(printed.split("\n").filter((line) => line.startsWith("warning: the run folder "))).toHaveLength(1);
    });
  });
});
