import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { repoRoot, run, withTempWorkspace } from "../../support/temp-workspace.ts";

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
