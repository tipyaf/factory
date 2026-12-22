import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import boxConfig from "../../../../../vitest.integration.box.config.ts";
import linuxConfig from "../../../../../vitest.integration.linux.config.ts";
import { parseBoxChecks } from "../../../src/check/box-checks.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const INSTALL = "pnpm install --frozen-lockfile";

interface Workflow {
  readonly jobs: { readonly suite: { readonly steps: readonly { readonly run?: string }[] } };
}

/** The `run` values of the `suite` job after its install step that start with `node ` or `pnpm `, in order. */
async function suiteCommands(): Promise<readonly string[]> {
  const workflow = parse(await readFile(join(repoRoot, ".github/workflows/ci.yml"), "utf8")) as Workflow;
  const runs = workflow.jobs.suite.steps.map((step) => step.run);
  const install = runs.indexOf(INSTALL);
  expect(install).toBeGreaterThanOrEqual(0);
  return runs
    .slice(install + 1)
    .filter((run): run is string => run !== undefined && (run.startsWith("node ") || run.startsWith("pnpm ")));
}

describe("box/checks.yaml", () => {
  it("REQ-048/S-1/AC-3 is valid and runs the suite job's commands in order, with test:box for test:linux", async () => {
    const result = parseBoxChecks(await readFile(join(repoRoot, "box/checks.yaml"), "utf8")) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    const checks = result["checks"] as readonly { readonly command: string }[];
    const expected = (await suiteCommands()).map((run) => (run === "pnpm test:linux" ? "pnpm test:box" : run));
    expect(expected).toContain("pnpm test:box");
    expect(checks.map((check) => check.command)).toEqual(expected);
  });

  it("REQ-048/S-1/AC-3 test:box is test:linux with the box integration config", async () => {
    const manifest = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as {
      readonly scripts: Record<string, string>;
    };
    const linux = manifest.scripts["test:linux"] ?? "";
    expect(linux).toContain("vitest.integration.linux.config.ts");
    expect(manifest.scripts["test:box"]).toBe(
      linux.replace("vitest.integration.linux.config.ts", "vitest.integration.box.config.ts"),
    );
  });

  it("REQ-048/S-1/AC-3 the box integration config excludes the host tests, last, after the Linux excludes", () => {
    const linuxExclude = linuxConfig.test?.exclude ?? [];
    expect(linuxExclude.length).toBeGreaterThan(0);
    expect(boxConfig.test?.exclude).toEqual([...linuxExclude, "packages/*/test/integration/host/**"]);
  });
});
