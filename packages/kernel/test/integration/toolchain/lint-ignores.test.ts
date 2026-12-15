import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

describe("REQ-025/S-6 eslint leaves the session worktrees out", () => {
  it("REQ-025/S-6/AC-1 ignores the session worktrees and still lints the repository's files", async () => {
    const eslint = new ESLint({ cwd: repoRoot });

    expect(await eslint.isPathIgnored(".claude/worktrees/req-025-specs/packages/kernel/src/index.ts")).toBe(true);
    expect(await eslint.isPathIgnored(".claude/worktrees/req-025-specs/eslint.config.js")).toBe(true);

    expect(await eslint.isPathIgnored("packages/kernel/src/index.ts")).toBe(false);
    expect(await eslint.isPathIgnored("eslint.config.js")).toBe(false);
    expect(await eslint.isPathIgnored("scripts/mutation.ts")).toBe(false);
  });
});
