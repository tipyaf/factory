import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, withStoryRepo } from "../../support/story-repo.ts";

const INDEX_FILE = "packages/kernel/src/index.ts";
const INDEX_TEST_FILE = "packages/kernel/test/unit/index.test.ts";
const FILES = {
  [INDEX_TEST_FILE]: [
    'import { expect, it } from "vitest";',
    'import { name } from "../../src/index.ts";',
    'it("names the component", () => { expect(name).toBe("kernel"); });',
    "",
  ].join("\n"),
  "packages/kernel/test/unit/other.test.ts": 'import { expect, it } from "vitest";\nit("adds", () => { expect(1 + 1).toBe(2); });\n',
};

describe("REQ-015/S-3 the fx check impacted command", () => {
  it("REQ-015/S-3/AC-3 prints the impacted test files and their count, and exits with 0", async () => {
    await withStoryRepo(async (repo) => {
      const result = await fx(["check", "impacted", INDEX_FILE], repo.root);
      expect(result.code, result.stderr).toBe(0);
      const lines = result.stdout.split("\n").filter((line) => line.trim() !== "");
      expect(lines).toEqual([INDEX_TEST_FILE, "1 impacted test files"]);
    }, FILES);
  });

  it("REQ-015/S-3/AC-3 --json prints only the impacted files", async () => {
    await withStoryRepo(async (repo) => {
      const result = await fx(["check", "impacted", INDEX_FILE, "--json"], repo.root);
      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ files: [INDEX_TEST_FILE] });
    }, FILES);
  });

  it("REQ-015/S-3/AC-3 a root-relative path written with ./ or as an absolute path names the same file", async () => {
    await withStoryRepo(async (repo) => {
      const root = await realpath(repo.root);
      for (const file of [`./${INDEX_FILE}`, join(root, INDEX_FILE)]) {
        const result = await fx(["check", "impacted", file], repo.root);
        expect(result.code, result.stderr).toBe(0);
        const lines = result.stdout.split("\n").filter((line) => line.trim() !== "");
        expect(lines, file).toEqual([INDEX_TEST_FILE, "1 impacted test files"]);
      }
    }, FILES);
  });

  it("REQ-015/S-3/AC-3 no file is wrong usage: the usage names fx check impacted, and it exits with 2", async () => {
    await withStoryRepo(async (repo) => {
      const result = await fx(["check", "impacted"], repo.root);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("fx check impacted");
    }, FILES);
  });
});
