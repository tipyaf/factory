import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot } from "../../support/temp-workspace.ts";

interface Step {
  readonly run?: string;
  readonly uses?: string;
}

interface Job {
  readonly "runs-on": string;
  readonly steps: readonly Step[];
}

interface Workflow {
  readonly jobs: Readonly<Record<string, Job>>;
}

async function workflow(file: string): Promise<Workflow> {
  return parse(await readFile(join(repoRoot, ".github", "workflows", file), "utf8")) as Workflow;
}

async function jobRunning(file: string, command: string): Promise<Job> {
  const job = Object.values((await workflow(file)).jobs).find((candidate) => candidate.steps.some((step) => step.run?.trim() === command));
  if (job === undefined) throw new Error(`no job of ${file} runs ${command}`);
  return job;
}

describe("REQ-026/S-2 CI proves the sandbox", () => {
  // The split by platform (P-27): the sandbox tests run in the macOS workflow (macos.yml, `pnpm test:macos`), the mutation dry run ends the unit test job of ci.yml.
  it("REQ-026/S-2/AC-3 the macOS test job runs on macos-15 and puts a checksum-checked Claude Code on the PATH before pnpm test:macos, with no installer script, and on Linux the integration tests run on ubuntu-24.04 and the unit test job ends with the mutation dry run", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeSha256?: Readonly<Record<string, unknown>> } };
    expect(manifest.fx.claudeCodeSha256?.["darwin-arm64"]).toMatch(/^[0-9a-f]{64}$/);

    const job = await jobRunning("macos.yml", "pnpm test:macos");
    expect(job["runs-on"]).toBe("macos-15");
    const testIndex = job.steps.findIndex((step) => step.run?.trim() === "pnpm test:macos");
    const before = job.steps
      .slice(0, testIndex)
      .map((step) => step.run ?? "")
      .join("\n");
    const download = before.indexOf("https://downloads.claude.ai/claude-code-releases/");
    const check = before.indexOf("shasum -a 256 -c");
    const path = before.indexOf("GITHUB_PATH");
    expect(download).toBeGreaterThanOrEqual(0);
    expect(before).toContain("claudeCodeVersion");
    expect(before).toContain("darwin-arm64/claude");
    expect(before).toContain("claudeCodeSha256['darwin-arm64']");
    expect(check).toBeGreaterThan(download);
    expect(path).toBeGreaterThan(check);
    expect(before.indexOf("chmod")).toBeGreaterThan(check);

    const steps = (await Promise.all(["ci.yml", "macos.yml"].map(workflow))).flatMap((file) => Object.values(file.jobs).flatMap((candidate) => candidate.steps));
    expect(steps.filter((step) => (step.run ?? "").includes("install.sh")).map((step) => step.run)).toEqual([]);
    const linux = await jobRunning("ci.yml", 'pnpm exec vitest run -c vitest.integration.linux.config.ts --shard="$SHARD/3"');
    expect(linux["runs-on"]).toBe("ubuntu-24.04");
    const unit = await jobRunning("ci.yml", "pnpm exec vitest run");
    expect(unit.steps.at(-1)?.run?.trim()).toBe("pnpm mutation --dry-run");
  });
});

describe("the macOS workflow is run by hand", () => {
  it("macos.yml has no trigger but workflow_dispatch: the macOS proof is run locally before a merge of code", async () => {
    const source = await readFile(join(repoRoot, ".github", "workflows", "macos.yml"), "utf8");
    expect(Object.keys((parse(source) as { readonly on: Readonly<Record<string, unknown>> }).on)).toEqual(["workflow_dispatch"]);
  });
});

describe("REQ-045/S-2 each workflow reads the Claude Code pin of its own platform", () => {
  it("REQ-045/S-2/AC-2 the macOS job reads the darwin-arm64 key for the darwin-arm64 binary and no step of ci.yml reads the pin", async () => {
    const job = await jobRunning("macos.yml", "pnpm test:macos");
    const testIndex = job.steps.findIndex((step) => step.run?.trim() === "pnpm test:macos");
    const before = job.steps
      .slice(0, testIndex)
      .map((step) => step.run ?? "")
      .join("\n");
    expect(before).toContain("claudeCodeSha256['darwin-arm64']");
    expect(before).toContain("darwin-arm64/claude");

    const ci = Object.values((await workflow("ci.yml")).jobs).flatMap((candidate) => candidate.steps);
    expect(ci.filter((step) => JSON.stringify(step).includes("claudeCodeSha256"))).toEqual([]);
  });
});
