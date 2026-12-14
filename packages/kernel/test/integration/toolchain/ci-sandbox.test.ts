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

async function workflow(): Promise<Workflow> {
  return parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;
}

async function suite(): Promise<Job> {
  const job = Object.values((await workflow()).jobs).find((candidate) => candidate.steps.some((step) => step.run?.trim() === "pnpm test"));
  if (job === undefined) throw new Error("no job runs pnpm test");
  return job;
}

describe("REQ-026/S-2 CI proves the sandbox", () => {
  it("REQ-026/S-2/AC-3 the test job runs on macos-15 and puts a checksum-checked Claude Code on the PATH before pnpm test, with no installer script and the mutation dry run last", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeSha256?: unknown } };
    expect(manifest.fx.claudeCodeSha256).toMatch(/^[0-9a-f]{64}$/);

    const job = await suite();
    expect(job["runs-on"]).toBe("macos-15");
    const testIndex = job.steps.findIndex((step) => step.run?.trim() === "pnpm test");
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
    expect(before).toContain("claudeCodeSha256");
    expect(check).toBeGreaterThan(download);
    expect(path).toBeGreaterThan(check);
    expect(before.indexOf("chmod")).toBeGreaterThan(check);

    const steps = Object.values((await workflow()).jobs).flatMap((candidate) => candidate.steps);
    expect(steps.filter((step) => (step.run ?? "").includes("install.sh")).map((step) => step.run)).toEqual([]);
    expect(job.steps.at(-1)?.run?.trim()).toBe("pnpm mutation --dry-run");
  });
});
