import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

describe("REQ-041/S-2 the reviewer's scratch folder and the lint", () => {
  it("REQ-041/S-2/AC-3 the root ESLint config ignores .fx and still lints the source", async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    expect(await eslint.isPathIgnored(".fx/proofs/scratch.ts")).toBe(true);
    expect(await eslint.isPathIgnored("packages/kernel/src/cli/main.ts")).toBe(false);
  });
});
