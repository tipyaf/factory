import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";

describe("REQ-001/S-4 the fx command-line entry point", () => {
  it("REQ-001/S-4/AC-1 prints the package version", async () => {
    const manifest = JSON.parse(
      await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8"),
    ) as { version: string };
    const result = await run("pnpm", ["exec", "fx", "--version"], repoRoot);
    expect(result.stdout).toBe(manifest.version + "\n");
    expect(result.code).toBe(0);
  });

  it("REQ-001/S-4/AC-3 rejects an unknown command", async () => {
    const result = await run("pnpm", ["exec", "fx", "nope"], repoRoot);
    expect(result.stderr).toContain("unknown command: nope");
    expect(result.code).toBe(2);
  });
});
