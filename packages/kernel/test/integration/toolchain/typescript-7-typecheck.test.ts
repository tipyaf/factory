import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run, withTempWorkspace } from "../../support/temp-workspace.ts";
import { typescriptPin } from "../../support/typescript-pin.ts";

describe("REQ-042/S-1 typecheck on typescript 7", () => {
  it("REQ-042/S-1/AC-3 the installed tsc is the pinned version and pnpm typecheck exits 0", async () => {
    await withTempWorkspace(async (dir) => {
      const version = await run(join(dir, "node_modules", ".bin", "tsc"), ["--version"], dir);
      expect(version.code).toBe(0);
      expect(version.stdout.trim().split("\n").some((line) => line.trimEnd().endsWith(` ${typescriptPin()}`))).toBe(true);

      const typecheck = await run("pnpm", ["typecheck"], dir);
      expect(typecheck.stdout + typecheck.stderr).not.toContain("error TS");
      expect(typecheck.code).toBe(0);
    });
  }, 600_000);
});
