import { chmod, mkdir, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { secretFingerprint } from "../../../src/check/secrets.ts";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { nextRunId } from "../../../src/measure/record.ts";
import { ALLOW_FILE, MALFORMED_ALLOW, NPM_SECRET, PLAIN_VALUE } from "../../support/fake-secrets.ts";
import { FIXTURES, fakeClaude, jsonLines, STEPS, SUCCESS_OUTPUT, TARGET, withStoryRepo } from "../../support/story-repo.ts";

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
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE", "GH_TOKEN"]) {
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
      const input = { ...INPUT, prompt: `Use ${PLAIN_VALUE}, then ${PLAIN_VALUE} again.`, playbook: `Publish with ${NPM_SECRET}.\nOr ${OTHER_NPM} and ${NPM_SECRET}.` };
      const result = await runAgentOnce({ ...input, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });

      expect(await fake.prompts()).toEqual(["Use [masked:GH_TOKEN], then [masked:GH_TOKEN] again."]);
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
