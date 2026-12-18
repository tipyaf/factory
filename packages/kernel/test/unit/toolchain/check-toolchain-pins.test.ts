import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = new URL("../../../../../", import.meta.url);
const COMMAND = "node scripts/check-toolchain-pins.ts";

interface Workflow {
  readonly jobs: Readonly<Record<string, { readonly steps: readonly { readonly run?: string }[] } | undefined>>;
}

function readText(path: string): string {
  return readFileSync(new URL(path, root), "utf8");
}

describe("REQ-042/S-2 the test scripts and CI run the pin check", () => {
  it("REQ-042/S-2/AC-2 the test and test:linux scripts run the pin check", () => {
    const scripts = (JSON.parse(readText("package.json")) as { scripts: Readonly<Record<string, string | undefined>> }).scripts;
    expect(scripts["test"]).toContain(COMMAND);
    expect(scripts["test:linux"]).toContain(COMMAND);
  });

  it("REQ-042/S-2/AC-2 the suite job of ci.yml runs the pin check after pnpm install --frozen-lockfile", () => {
    const steps = (parse(readText(".github/workflows/ci.yml")) as Workflow).jobs["suite"]?.steps ?? [];
    const install = steps.findIndex((step) => step.run?.trim() === "pnpm install --frozen-lockfile");
    const check = steps.findIndex((step) => step.run?.includes(COMMAND) === true);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(check).toBeGreaterThan(install);
  });
});
