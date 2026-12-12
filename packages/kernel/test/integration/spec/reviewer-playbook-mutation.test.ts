import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "reviewer.md";
const PLAYBOOK = join(repoRoot, "packages", "kernel", "playbooks", FILE_NAME);

/** The body of the `## <title>` section, up to the next level-2 heading. */
function section(text: string, title: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  expect(start, `section "${title}"`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("REQ-016/S-1 the reviewer playbook forbids mutation proofs", () => {
  it("REQ-016/S-1/AC-3 passes checkPlaybook at effort high, forbids mutation runs and no longer asks for test gaps", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    expect(read.ok ? read.file.frontMatter["effort"] : undefined).toBe("high");
    expect(section(text, "Never")).toContain("mutation");
    expect(text).not.toContain("A test gap (a surviving mutant, a missing test) is a finding too");
  });
});
