import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secretFingerprint } from "../../../src/check/secrets.ts";
import { runBoxCi } from "../../../src/loop/box-ci.ts";
import { type KernelRepo, withKernelRepo } from "../../support/box-kernel-repo.ts";
import { ALLOW_FILE, GITHUB_SECRET, NPM_SECRET } from "../../support/fake-secrets.ts";

const AT = "2026-12-20T10:00:00.000Z";
const TOKEN = ["github", "pat", "T".repeat(82)].join("_");
const CLEAN_LOG = "10:00AM INF 1 commits scanned.\n10:00AM INF no leaks found\n";
const FOUND_LOG = "10:00AM INF 1 commits scanned.\n10:00AM WRN leaks found: 2\n";

const MAIN: Readonly<Record<string, string>> = {
  "box/checks.yaml": [
    "version: 1",
    "branches: [fx/]",
    "checks:",
    "  - id: a",
    "    command: node a.js",
    "    timeout_min: 5",
    "kernel_checks:",
    "  - id: secrets",
    "    timeout_min: 5",
    "  - id: gitleaks",
    "    timeout_min: 5",
    "",
  ].join("\n"),
  "package.json": `${JSON.stringify({ name: "t", private: true })}\n`,
  ".gitleaks.toml": 'title = "main"\n',
  // Valid on the day of the run's clock, whatever the real day.
  [ALLOW_FILE]: ["format: 1", "allow:", `  - fingerprint: "${secretFingerprint(NPM_SECRET)}"`, "    reason: an invented value of a test", "    expires: 2026-12-20", ""].join("\n"),
};

interface Status {
  readonly state: "error" | "failure" | "pending" | "success";
  readonly context: string;
  readonly description: string;
}

interface GitleaksCall {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly entries: readonly string[];
}

/** Ports that record the order of the calls; the install ends with `installCode` and gitleaks answers with `log`. */
function fakePorts(options: { readonly installCode: number; readonly log: string; readonly withKernel: boolean }) {
  const events: string[] = [];
  const posts: Status[] = [];
  const gitleaksCalls: GitleaksCall[] = [];
  const kernel = {
    audit: () => {
      events.push("audit");
      return Promise.resolve({ report: undefined, timedOut: false });
    },
    gitleaks: async (args: readonly string[], cwd: string) => {
      events.push("gitleaks");
      gitleaksCalls.push({ args, cwd, entries: await readdir(cwd) });
      return { code: options.log === CLEAN_LOG ? 0 : 1, log: options.log, timedOut: false };
    },
  };
  const ports = {
    readToken: () => Promise.resolve({ token: TOKEN }),
    post: (status: Status) => {
      posts.push(status);
      return Promise.resolve({ ok: true as const });
    },
    install: () => {
      events.push("install");
      return Promise.resolve({ code: options.installCode, timedOut: false, tunnels: 0, refused: 0 });
    },
    runCheck: (check: { readonly id: string }) => {
      events.push(`check ${check.id}`);
      return Promise.resolve({ code: 0, timedOut: false, output: "" });
    },
    now: () => AT,
    bootId: () => "0f8fad5b-d9cb-469f-a165-70867728950e",
    pidAlive: () => false,
    ...(options.withKernel ? { kernel } : {}),
  };
  return { ports, events, posts, gitleaksCalls };
}

function runFlow(repo: KernelRepo, sha: string, ports: ReturnType<typeof fakePorts>["ports"]) {
  return runBoxCi({ sha, repo: { owner: "tipyaf", repo: "factory" }, clone: repo.clone, workParent: repo.workParent, results: repo.results }, ports);
}

/** The states posted for each context, in order. */
function statesOf(posts: readonly Status[]): Record<string, string[]> {
  const states: Record<string, string[]> = {};
  for (const { context, state } of posts) (states[context] ??= []).push(state);
  return states;
}

const lastOf = (posts: readonly Status[], id: string): Status | undefined => posts.findLast((post) => post.context === `factory-box/${id}`);

async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-062/S-3 fx box ci and the kernel checks", () => {
  it("REQ-062/S-3/AC-5 runs each kernel check before the install, and a failed install keeps their states", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/leak", "main", { "src/leak.txt": `${GITHUB_SECRET}\n`, "src/accepted.txt": `${NPM_SECRET}\n` });
      const folder = join(repo.workParent, `${sha}.kernel`);
      // A folder left by a run that was killed.
      await mkdir(repo.workParent, { mode: 0o700 });
      await mkdir(join(folder, "gitleaks"), { recursive: true });
      await writeFile(join(folder, "gitleaks", "planted"), "planted\n");

      const { ports, events, posts, gitleaksCalls } = fakePorts({ installCode: 1, log: CLEAN_LOG, withKernel: true });
      const result = await runFlow(repo, sha, ports);
      expect(result.exit, JSON.stringify(result.problems)).toBe(1);
      expect(events).toEqual(["gitleaks", "install"]);
      expect(gitleaksCalls.map(({ cwd, entries }) => ({ cwd, entries }))).toEqual([{ cwd: join(folder, "gitleaks"), entries: [] }]);
      expect(gitleaksCalls[0]?.args).toContain(`--log-opts=-m ${repo.main}..${sha}`);

      expect(new Set(posts.slice(0, 4).map((post) => `${post.context} ${post.state}`))).toEqual(
        new Set(["gate", "secrets", "gitleaks", "a"].map((id) => `factory-box/${id} pending`)),
      );
      expect(statesOf(posts)).toEqual({
        "factory-box/gate": ["pending", "failure"],
        "factory-box/secrets": ["pending", "failure"],
        "factory-box/gitleaks": ["pending", "success"],
        "factory-box/a": ["pending", "error"],
      });
      expect(lastOf(posts, "secrets")?.description).toBe("failed: SECRET_FOUND (1 problems)");
      expect(lastOf(posts, "gitleaks")?.description).toBe("passed");

      const found = result.problems.filter((problem) => problem.code === "SECRET_FOUND");
      expect(found).toHaveLength(1);
      expect(found[0]?.message).toMatch(/^secrets src\/leak\.txt:1 /);
      const recorded = (await readFile(join(repo.results, `${sha}.jsonl`), "utf8")).trim();
      const checks = (JSON.parse(recorded) as { readonly checks: readonly { readonly id: string; readonly state: string }[] }).checks;
      expect(Object.fromEntries(checks.map(({ id, state }) => [id, state]))).toEqual({ secrets: "failure", gitleaks: "success", a: "error" });
      expect(await exists(folder)).toBe(false);
    });
  });

  it("REQ-062/S-3/AC-5 a failed kernel check alone fails the gate, though the install and the declared check pass", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/a", "main", { "src/a.txt": "a\n" });
      const { ports, events, posts } = fakePorts({ installCode: 0, log: FOUND_LOG, withKernel: true });
      const result = await runFlow(repo, sha, ports);
      expect(result.exit, JSON.stringify(result.problems)).toBe(1);
      expect(events).toEqual(["gitleaks", "install", "check a"]);
      expect(lastOf(posts, "secrets")?.state).toBe("success");
      expect(lastOf(posts, "gitleaks")?.description).toBe("failed: GITLEAKS_FOUND (1 problems)");
      expect(lastOf(posts, "a")?.state).toBe("success");
      expect(posts.at(-1)).toEqual({ state: "failure", context: "factory-box/gate", description: `1 of 3 checks failed on main ${repo.main.slice(0, 7)}` });
      expect(result.problems.map((problem) => problem.code)).toContain("GITLEAKS_FOUND");
    });
  });

  it("REQ-062/S-3/AC-5 a commit that changes a file under .github/ gets an error for each kernel check, and none is run", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/workflow", "main", { ".github/dependabot.yml": "version: 2\n" });
      const { ports, events, posts } = fakePorts({ installCode: 0, log: CLEAN_LOG, withKernel: true });
      const result = await runFlow(repo, sha, ports);
      expect(result.exit, JSON.stringify(result.problems)).toBe(1);
      expect(events).toEqual([]);
      expect(statesOf(posts)).toEqual({
        "factory-box/gate": ["pending", "failure"],
        "factory-box/secrets": ["pending", "error"],
        "factory-box/gitleaks": ["pending", "error"],
        "factory-box/a": ["pending", "error"],
      });
    });
  });

  it("REQ-062/S-3/AC-5 a declared kernel check without the kernel port ends the run before anything is posted", async () => {
    await withKernelRepo(MAIN, async (repo) => {
      const sha = await repo.commit("fx/a", "main", { "src/a.txt": "a\n" });
      const { ports, events, posts } = fakePorts({ installCode: 0, log: CLEAN_LOG, withKernel: false });
      const result = await runFlow(repo, sha, ports);
      expect(result.exit).toBe(2);
      expect(result.problems.map((problem) => problem.code)).toEqual(["BOX_CI_ERROR"]);
      expect(posts).toEqual([]);
      expect(events).toEqual([]);
    });
  });
});
