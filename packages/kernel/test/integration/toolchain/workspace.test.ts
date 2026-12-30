import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { run, withTempWorkspace } from "../../support/temp-workspace.ts";

async function addSource(dir: string, name: string, content: string): Promise<void> {
  const srcDir = join(dir, "packages", "kernel", "src");
  await mkdir(srcDir, { recursive: true });
  await writeFile(join(srcDir, name), content);
}

describe("REQ-001/S-1 workspace with strict TypeScript and lint", () => {
  it("REQ-001/S-1/AC-1 type check rejects an implicit any", async () => {
    await withTempWorkspace(async (dir) => {
      await addSource(dir, "implicit-any.ts", "export function twice(value) {\n  return value * 2;\n}\n");
      const result = await run("pnpm", ["typecheck"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("implicit-any.ts");
    });
  });

  it("REQ-001/S-1/AC-2 type check rejects unchecked index access", async () => {
    await withTempWorkspace(async (dir) => {
      await addSource(
        dir,
        "unchecked-index.ts",
        "export function firstLength(items: string[]): number {\n  return items[0].length;\n}\n",
      );
      const result = await run("pnpm", ["typecheck"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("unchecked-index.ts");
    });
  });

  it("REQ-001/S-1/AC-3 lint rejects an eslint-disable comment", async () => {
    await withTempWorkspace(async (dir) => {
      await addSource(
        dir,
        "eslint-suppression.ts",
        ["// eslint", "-disable-next-line no-var\n", "export const value: number = 1;\n"].join(""),
      );
      const result = await run("pnpm", ["lint"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("eslint-suppression.ts");
    });
  }, 600_000);

  it("REQ-001/S-1/AC-3 lint rejects a type suppression comment", async () => {
    await withTempWorkspace(async (dir) => {
      await addSource(
        dir,
        "ts-suppression.ts",
        ["// @ts", "-expect-error unused on purpose\n", "export const value: number = 1;\n"].join(""),
      );
      const result = await run("pnpm", ["lint"], dir);
      expect(result.code).not.toBe(0);
      expect(result.stdout + result.stderr).toContain("ts-suppression.ts");
    });
  }, 600_000);

  it("REQ-001/S-1/AC-4 the delivered workspace passes type check and lint", async () => {
    await withTempWorkspace(async (dir) => {
      const typecheck = await run("pnpm", ["typecheck"], dir);
      expect(typecheck.code).toBe(0);
      const lint = await run("pnpm", ["lint"], dir);
      expect(lint.code).toBe(0);
    });
  }, 600_000);
});
