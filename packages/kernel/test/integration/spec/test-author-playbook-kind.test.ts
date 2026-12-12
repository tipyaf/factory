import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const PLAYBOOK = join(repoRoot, "packages", "kernel", "playbooks", "test-author.md");

/** The body of the `## <title>` section, up to the next level-2 heading. */
function section(text: string, title: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  expect(start, `section "${title}"`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("REQ-016/S-6 the test author playbook for a test-only story", () => {
  it("REQ-016/S-6/AC-4 Never does not forbid the predicted files a test-only story may write", async () => {
    const never = section(await readFile(PLAYBOOK, "utf8"), "Never").split("\n").map((line) => line.trim());
    expect(never).not.toContain("- Write outside the test folder named in the prompt.");
  });
});
