import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { repoRoot, run, withTempWorkspace } from "../../../support/temp-workspace.ts";

// The copies leave out the real kernel code and tests so mutation runs only on the files written here.
const OMIT = { omit: ["packages/kernel/src", "packages/kernel/test"] } as const;

async function write(dir: string, path: string, content: string): Promise<void> {
  const full = join(dir, path);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
}

const SPEC_SOURCE = `export function classify(n: number): string {
  if (n < 0) return "negative";
  if (n === 0) return "zero";
  return "positive";
}
`;

// Covers only the first branch: some mutants survive.
const SPEC_TEST = `import { expect, it } from "vitest";
import { classify } from "../../src/spec/sample.ts";

it("classifies a negative number", () => {
  expect(classify(-1)).toBe("negative");
});
`;

const CLI_SOURCE = `export function greet(name: string): string {
  return name === "" ? "hello" : "hello " + name;
}
`;

const CLI_TEST = `import { expect, it } from "vitest";
import { greet } from "../../src/cli/other.ts";

it("greets by name", () => {
  expect(greet("Ada")).toBe("hello Ada");
});
`;

// scripts/mutation.ts imports the kernel's scoring module (REQ-008/S-8): the copy keeps the modules it loads, and only
// src/spec/ stays business logic, so that the scoring module itself is not mutated.
const SCRIPT_MODULES = ["packages/kernel/src/measure/mutation.ts", "packages/kernel/src/spec/common.ts"];

async function keepScriptModules(dir: string): Promise<void> {
  for (const path of SCRIPT_MODULES) await write(dir, path, await readFile(join(repoRoot, path), "utf8"));
  const file = join(dir, ".factory", "project.yaml");
  const project = parse(await readFile(file, "utf8")) as { components: Record<string, { business_logic?: string[] }> };
  for (const component of Object.values(project.components)) component.business_logic = [];
  const kernel = project.components["kernel"];
  if (kernel !== undefined) kernel.business_logic = ["src/spec/**"];
  await writeFile(file, stringify(project));
}

interface MutationReport {
  readonly files: Record<string, unknown>;
}

describe("REQ-001/S-3 mutation testing with a JSON report", () => {
  it("REQ-001/S-3/AC-1 produces a report and a score without blocking", async () => {
    await withTempWorkspace(async (dir) => {
      await keepScriptModules(dir);
      await write(dir, "packages/kernel/src/spec/sample.ts", SPEC_SOURCE);
      await write(dir, "packages/kernel/test/unit/sample.test.ts", SPEC_TEST);
      const result = await run("pnpm", ["mutation"], dir);
      const report = await readFile(join(dir, "reports", "mutation", "mutation.json"), "utf8");
      expect(() => JSON.parse(report) as unknown).not.toThrow();
      expect(result.stdout.split("\n").some((line) => line.startsWith("Mutation score:"))).toBe(true);
      expect(result.code).toBe(0);
    }, OMIT);
  });

  it("REQ-001/S-3/AC-2 mutates only business logic", async () => {
    await withTempWorkspace(async (dir) => {
      await keepScriptModules(dir);
      await write(dir, "packages/kernel/src/spec/sample.ts", SPEC_SOURCE);
      await write(dir, "packages/kernel/test/unit/sample.test.ts", SPEC_TEST);
      await write(dir, "packages/kernel/src/cli/other.ts", CLI_SOURCE);
      await write(dir, "packages/kernel/test/unit/other.test.ts", CLI_TEST);
      const result = await run("pnpm", ["mutation"], dir);
      expect(result.code).toBe(0);
      const report = JSON.parse(
        await readFile(join(dir, "reports", "mutation", "mutation.json"), "utf8"),
      ) as MutationReport;
      const files = Object.keys(report.files);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(file).toContain("packages/kernel/src/spec/");
    }, OMIT);
  });
});

// Passes under `pnpm test`, but Stryker instruments sample.ts in its sandbox, so the text read from disk differs there.
const SOURCE_TEXT_TEST = `import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("keeps the source text unchanged", () => {
  const text = readFileSync(new URL("../../src/spec/sample.ts", import.meta.url), "utf8");
  expect(text).toBe(${JSON.stringify(SPEC_SOURCE)});
});
`;

async function writeSpecSample(dir: string): Promise<void> {
  await keepScriptModules(dir);
  await write(dir, "packages/kernel/src/spec/sample.ts", SPEC_SOURCE);
  await write(dir, "packages/kernel/test/unit/sample.test.ts", SPEC_TEST);
}

async function exists(path: string): Promise<boolean> {
  return readFile(path).then(
    () => true,
    () => false,
  );
}

interface Workflow {
  readonly jobs: Record<string, { readonly steps: readonly { readonly run?: string }[] }>;
}

describe("REQ-020/S-3 Stryker's initial test run on every pull request", () => {
  it("REQ-020/S-3/AC-1 a passing dry run exits with 0 and writes no report", async () => {
    await withTempWorkspace(async (dir) => {
      await writeSpecSample(dir);
      const result = await run("pnpm", ["mutation", "--dry-run"], dir);
      expect(result.stdout).toContain("Mutation dry run: passed");
      expect(result.stdout.split("\n").some((line) => line.startsWith("Mutation score:"))).toBe(false);
      expect(await exists(join(dir, "reports", "mutation", "mutation.json"))).toBe(false);
      expect(result.code).toBe(0);
    }, OMIT);
  });

  it("REQ-020/S-3/AC-2 a test that only Stryker's sandbox breaks fails the dry run", async () => {
    await withTempWorkspace(async (dir) => {
      await writeSpecSample(dir);
      await write(dir, "packages/kernel/test/unit/source-text.test.ts", SOURCE_TEXT_TEST);
      const result = await run("pnpm", ["mutation", "--dry-run"], dir);
      expect(result.stdout).toContain("Mutation dry run: failed");
      expect(result.stdout).not.toContain("Mutation dry run: passed");
      expect(result.code).toBe(1);
    }, OMIT);
  });

  it("REQ-020/S-3/AC-3 an unknown argument is wrong usage", async () => {
    await withTempWorkspace(async (dir) => {
      await writeSpecSample(dir);
      const result = await run("node", ["scripts/mutation.ts", "--fast"], dir);
      expect(result.stderr).toContain("usage: node scripts/mutation.ts [--dry-run]");
      expect(result.code).toBe(2);
      expect(await exists(join(dir, "reports", "mutation", "mutation.json"))).toBe(false);
    }, OMIT);
  });

  it("REQ-020/S-3/AC-4 CI runs the dry run as its last step, after the tests", async () => {
    const workflow = parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;
    // CI runs its parts side by side (REQ-077 H-4): the dry run is the last step of the unit test job, after the unit tests.
    const job = Object.values(workflow.jobs).find((candidate) => candidate.steps.some((step) => step.run?.trim() === "pnpm mutation --dry-run"));
    const runs = (job?.steps ?? []).map((step) => step.run?.trim());
    expect(runs.at(-1)).toBe("pnpm mutation --dry-run");
    expect(runs.slice(0, -1)).toContain("pnpm exec vitest run");
  });
});
