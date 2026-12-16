import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot } from "../../support/temp-workspace.ts";

interface Step {
  readonly run?: string;
  readonly uses?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly env?: Readonly<Record<string, string>>;
}

interface Job {
  readonly if?: string;
  readonly "runs-on": string;
  readonly "timeout-minutes"?: number;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly on: { readonly workflow_run?: { readonly workflows: readonly string[]; readonly types: readonly string[]; readonly branches: readonly string[] } };
  readonly permissions: Readonly<Record<string, string>>;
  readonly jobs: Readonly<Record<string, Job>>;
}

async function text(path: string): Promise<string> {
  return readFile(join(repoRoot, ".github", "workflows", path), "utf8");
}

describe("CI infra rerun workflow", () => {
  it("runs after a CI or macOS sandbox run on main completes, with least privilege, pinned actions and no secret", async () => {
    const source = await text("ci-infra-rerun.yml");
    const workflow = parse(source) as Workflow;
    const ci = parse(await text("ci.yml")) as { readonly name: string };
    const macos = existsSync(join(repoRoot, ".github", "workflows", "macos.yml")) ? (parse(await text("macos.yml")) as { readonly name: string }) : undefined;

    expect(workflow.on).toEqual({ workflow_run: { workflows: ["CI", "macOS sandbox"], types: ["completed"], branches: ["main"] } });
    expect(workflow.on.workflow_run?.workflows).toContain(ci.name);
    if (macos !== undefined) expect(workflow.on.workflow_run?.workflows).toContain(macos.name);
    expect(workflow.permissions).toEqual({});
    const jobs = Object.values(workflow.jobs);
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    if (job === undefined) throw new Error("no job");
    expect(job.permissions).toEqual({ actions: "write", checks: "read", contents: "read" });
    expect(job["runs-on"]).toBe("ubuntu-latest");
    expect(job["timeout-minutes"]).toBeLessThanOrEqual(10);

    const condition = (job.if ?? "").replace(/\s+/g, " ");
    expect(condition).toContain("github.event.workflow_run.conclusion == 'failure'");
    expect(condition).toContain("github.event.workflow_run.run_attempt == 1");
    expect(condition).toContain("github.event.workflow_run.event == 'push'");
    expect(condition).toContain("github.event.workflow_run.event == 'schedule'");

    for (const step of job.steps.filter((candidate) => candidate.uses !== undefined)) expect(step.uses).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
    const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@") === true);
    expect(checkout?.with).toEqual({ "persist-credentials": false });
    expect(job.steps.map((step) => step.run).filter((run) => run !== undefined)).toEqual(["node scripts/ci-infra-rerun.ts"]);
    expect(job.steps.at(-1)?.env).toEqual({ GITHUB_TOKEN: "${{ github.token }}", RUN_ID: "${{ github.event.workflow_run.id }}" });
    expect(source).not.toContain("secrets.");
    expect(source).not.toMatch(/head_sha|head_branch|pull_request/);
  });
});
