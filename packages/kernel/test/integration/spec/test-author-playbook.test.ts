import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "test-author.md";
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

/** The line index of the `## <title>` heading, or -1. */
function headingIndex(text: string, title: string): number {
  return text.split("\n").findIndex((line) => line.trim() === `## ${title}`);
}

describe("REQ-007/S-4 the test author playbook", () => {
  it("REQ-007/S-4/AC-1 passes checkPlaybook with the test author header and the v1 sections after Never", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect(header["agent"]).toBe("test-author");
    expect(header["stage"]).toBe("build");
    expect(header["tier"]).toBe("frontier");
    expect(header["effort"]).toBe("medium");
    const never = headingIndex(text, "Never");
    expect(never, "section Never").toBeGreaterThanOrEqual(0);
    expect(headingIndex(text, "Test budget"), "Test budget after Never").toBeGreaterThan(never);
    expect(headingIndex(text, "Arbitrating a dispute"), "Arbitrating a dispute after Never").toBeGreaterThan(never);
  });

  it("REQ-007/S-4/AC-2 Test budget states the cases and the limit", async () => {
    const budget = section(await readFile(PLAYBOOK, "utf8"), "Test budget");
    for (const term of ["happy", "rejection", "boundary", "concurrency", "timing", "security", "budget"]) {
      expect(budget, term).toContain(term);
    }
  });

  it("REQ-007/S-4/AC-3 Steps states the test names, the levels and the tests to update", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["full AC ID", "lowest level", "unit", "integration", "business_logic", "Existing tests to update"]) {
      expect(steps, term).toContain(term);
    }
  });

  it("REQ-007/S-4/AC-4 Arbitrating a dispute states the ruling file and the verdicts", async () => {
    const arbitration = section(await readFile(PLAYBOOK, "utf8"), "Arbitrating a dispute");
    for (const term of [".fx/ruling.yaml", "accepted", "rejected", "only the disputed test"]) {
      expect(arbitration, term).toContain(term);
    }
  });

  it("REQ-064/S-2/AC-2 Arbitrating a dispute states what to judge and to fix when the fault is in a support file", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const prompt = await readFile(join(repoRoot, "packages", "kernel", "playbooks", "prompts", "dispute.md"), "utf8");
    for (const part of [section(text, "Arbitrating a dispute"), prompt]) {
      const line = part.split("\n").find((item) => item.includes("fault is in a support file")) ?? "";
      for (const term of ["the named test is right", "judge the support file", "fix only that file"]) expect(line, part).toContain(term);
    }
    // The named test matches its criterion there, so that is no reason to reject.
    expect(prompt).toMatch(/^- `rejected` otherwise: the disputed file, test or support file, is right/m);
  });

  it("REQ-007/S-4/AC-5 Never forbids reading the implementation, real request IDs and commits", async () => {
    const never = section(await readFile(PLAYBOOK, "utf8"), "Never");
    for (const term of ["implementation", "REQ-010", "commit"]) {
      expect(never, term).toContain(term);
    }
  });
});
