import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

interface Step {
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly on: Readonly<Record<string, unknown>>;
  readonly permissions: Readonly<Record<string, string>>;
  readonly jobs: Readonly<Record<string, Job>>;
}

const BRANCH = "automation/pricing-table";
const TABLE = ".factory/pricing/2026-12.yaml";

async function load(): Promise<{ source: string; workflow: Workflow; job: Job; check: string; publish: Step }> {
  const source = await readFile(join(repoRoot, ".github", "workflows", "pricing-check.yml"), "utf8");
  const workflow = parse(source) as Workflow;
  const job = workflow.jobs["pricing"];
  const check = job?.steps.find((step) => step.id === "check")?.run;
  const publish = job?.steps.find((step) => step.env?.["BRANCH"] !== undefined);
  if (job === undefined || check === undefined || publish?.run === undefined) throw new Error("a job or step is missing");
  return { source, workflow, job, check, publish };
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "fx-pricing-workflow-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function command(path: string, body: string): Promise<void> {
  await writeFile(path, `#!/bin/bash\n${body}\n`);
  await chmod(path, 0o755);
}

/** A clone with a bare origin, a pricing table and fake `node` and `gh` commands first in the PATH. */
async function world(dir: string): Promise<{ shell: (script: string, env?: Record<string, string>) => Promise<RunResult>; repo: string; bin: string; git: (...args: string[]) => Promise<string> }> {
  const repo = join(dir, "repo");
  const bin = join(dir, "bin");
  await mkdir(join(repo, ".factory", "pricing"), { recursive: true });
  await mkdir(bin);
  await writeFile(join(repo, TABLE), "old\n");
  const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  const git = async (...args: string[]): Promise<string> => {
    const result = await run("git", args, repo);
    if (result.code !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  await git("init", "-q", "-b", "main");
  await git("init", "-q", "--bare", join(dir, "origin.git"));
  await git("remote", "add", "origin", join(dir, "origin.git"));
  await git("add", ".");
  await git(...identity, "commit", "-q", "-m", "base");
  const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}`, RUNNER_TEMP: dir, GITHUB_OUTPUT: join(dir, "output.txt"), CALLS: join(dir, "calls.txt") };
  // GitHub runs a step without `shell:` as `bash -e <file>`.
  const shell = async (script: string, extra: Record<string, string> = {}): Promise<RunResult> => {
    await writeFile(join(dir, "step.sh"), script);
    // Not through `run`: see prepare-script.test.ts.
    const step = spawnSync("bash", ["-e", "../step.sh"], { cwd: repo, encoding: "utf8", env: { ...process.env, ...env, ...extra } });
    return { code: step.status ?? 1, stdout: step.stdout, stderr: step.stderr };
  };
  return { shell, repo, bin, git };
}

describe("pricing check workflow", () => {
  it("runs each day and on demand, on main only, with least privilege, pinned actions and no secret", async () => {
    const { source, workflow, job, publish } = await load();

    expect(Object.keys(workflow.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(workflow.permissions).toEqual({});
    expect(job.permissions).toEqual({ contents: "write", "pull-requests": "read" });
    for (const step of job.steps.filter((candidate) => candidate.uses !== undefined)) expect(step.uses).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
    expect(job.steps.find((step) => step.uses?.startsWith("actions/checkout@") === true)?.with).toEqual({ "persist-credentials": false });
    // `prepare` would turn on the git hooks, which refuse the commit on a runner without gitleaks.
    expect(job.steps.map((step) => step.run)).toContain("pnpm install --frozen-lockfile --ignore-scripts");
    // Only the publishing step holds the token, and no expression is pasted into a script.
    expect(job.steps.filter((step) => JSON.stringify(step).includes("github.token"))).toEqual([publish]);
    for (const step of job.steps) expect(step.run ?? "").not.toContain("${{");
    expect(source).not.toContain("secrets.");
    expect(publish.if).toBe("steps.check.outputs.changed == 'true'");
    expect(publish.env?.["BRANCH"]).toBe(BRANCH);
    const last = job.steps.at(-1);
    expect(last?.if).toBe("steps.check.outputs.left == 'true'");
    expect(last?.run).toMatch(/exit 1\n$/);
  });

  it.each([
    { name: "up to date", body: 'echo "up to date"', code: 0, output: "" },
    { name: "the table was updated", body: `echo "NEW x"; echo new > ${TABLE}`, code: 0, output: "changed=true\n" },
    { name: "a new month's table", body: "echo new > .factory/pricing/2027-01.yaml", code: 0, output: "changed=true\n" },
    { name: "updated, with an absent model left", body: `echo "ABSENT y"; echo new > ${TABLE}; exit 1`, code: 0, output: "changed=true\nleft=true\n" },
    { name: "only an absent model", body: 'echo "ABSENT y"; exit 1', code: 0, output: "left=true\n" },
    { name: "the page is refused", body: 'echo "REFUSED: no heading"; exit 2', code: 2, output: "" },
  ])("the check step: $name", async ({ body, code, output }) => {
    await withTempDir(async (dir) => {
      const { check } = await load();
      const { shell, bin } = await world(dir);
      await command(join(bin, "node"), `[ "$*" = "scripts/pricing-check.ts --write" ] || exit 9\n${body}`);

      const result = await shell(check);

      expect(result.code).toBe(code);
      expect(await readFile(join(dir, "output.txt"), "utf8").catch(() => "")).toBe(output);
    });
  });

  it("the last step pushes the table alone to its branch, with the report in the commit message", async () => {
    await withTempDir(async (dir) => {
      const { publish } = await load();
      const { shell, repo, bin, git } = await world(dir);
      await command(join(bin, "gh"), 'echo "$*" >> "$CALLS"; if [ "$2" = list ]; then echo 0; fi');
      await writeFile(join(dir, "report.txt"), "NEW claude-opus-5-7\n");
      await writeFile(join(repo, TABLE), "new\n");
      await writeFile(join(repo, "stray.txt"), "stray\n");
      // A branch left by an earlier pull request, unrelated to this commit.
      const tree = await git("rev-parse", "main^{tree}");
      const stale = await git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit-tree", tree, "-m", "stale");
      await git("push", "-q", "origin", `${stale}:refs/heads/${BRANCH}`);

      const result = await shell(publish.run ?? "", { BRANCH });

      expect(result.code, result.stderr).toBe(0);
      expect(await git("diff", "--name-only", "main", `origin/${BRANCH}`)).toBe(TABLE);
      expect(await git("log", "-1", "--format=%B", `origin/${BRANCH}`)).toContain("NEW claude-opus-5-7");
      expect(await git("log", "-1", "--format=%B", `origin/${BRANCH}`)).not.toContain("@");
      const calls = await readFile(join(dir, "calls.txt"), "utf8");
      expect(calls).toContain(`pr list --head ${BRANCH} --state open --json isCrossRepository --jq map(select(.isCrossRepository | not)) | length`);
      expect(calls).toContain("auth setup-git");
      expect(calls).not.toContain("pr create");
    });
  });

  it("the last step leaves the branch of an open pull request alone", async () => {
    await withTempDir(async (dir) => {
      const { publish } = await load();
      const { shell, repo, bin, git } = await world(dir);
      await command(join(bin, "gh"), 'echo "$*" >> "$CALLS"; if [ "$2" = list ]; then echo 1; fi');
      await writeFile(join(repo, TABLE), "new\n");

      const result = await shell(publish.run ?? "", { BRANCH });

      expect(result.code, result.stderr).toBe(0);
      expect(await git("ls-remote", "origin")).toBe("");
    });
  });
});
