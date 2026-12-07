import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

const FILES: Readonly<Record<string, readonly string[]>> = {
  ".factory/project.yaml": ["format: 1", "components:", "  kernel:", "    path: packages/kernel"],
  "packages/kernel/playbooks/developer.md": [
    "---",
    "format: 1",
    "agent: developer",
    "stage: build",
    "tier: standard",
    "capabilities: [tool_calls]",
    "tools: [Read, Glob, Grep, Bash, Write, Edit]",
    "fallback: []",
    "data_ceiling: internal",
    "---",
    "## Mission",
    "Write the code.",
    "## Inputs",
    "- The story.",
    "## Steps",
    "- Make the tests pass.",
    "## Outputs",
    "- Code.",
    "## Never",
    "- Edit the tests.",
  ],
};

describe("REQ-007/S-1 fx spec check covers playbooks", () => {
  it("REQ-007/S-1/AC-4 a playbook without effort fails the check", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fx-playbook-"));
    try {
      for (const [path, lines] of Object.entries(FILES)) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), lines.join("\n") + "\n");
      }
      const result = await run(process.execPath, [MAIN, "spec", "check"], dir);
      expect(result.stdout).toMatch(/^packages\/kernel\/playbooks\/developer\.md:\d+ KEY_MISSING .*effort/m);
      expect(result.code).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
