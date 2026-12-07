import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "developer.md";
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

describe("REQ-007/S-5 the developer playbook", () => {
  it("REQ-007/S-5/AC-1 passes checkPlaybook with the developer header and the v1 sections after Never", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect(header["agent"]).toBe("developer");
    expect(header["stage"]).toBe("build");
    expect(header["tier"]).toBe("standard");
    expect(header["effort"]).toBe("medium");
    const never = headingIndex(text, "Never");
    expect(never, "section Never").toBeGreaterThanOrEqual(0);
    expect(headingIndex(text, "Disputes"), "Disputes after Never").toBeGreaterThan(never);
    expect(headingIndex(text, "Questions"), "Questions after Never").toBeGreaterThan(never);
  });

  it("REQ-007/S-5/AC-2 Steps states the predicted files, business_logic, the scoped runs and the checks", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["predicted files", "business_logic", "full suite", "type check", "lint"]) {
      expect(steps, term).toContain(term);
    }
  });

  it("REQ-007/S-5/AC-3 Disputes states the dispute file and its fields", async () => {
    const disputes = section(await readFile(PLAYBOOK, "utf8"), "Disputes");
    for (const term of [".fx/dispute.yaml", "test", "title", "criterion", "claim", "evidence"]) {
      expect(disputes, term).toContain(term);
    }
  });

  it("REQ-007/S-5/AC-4 Questions states the question file and its fields", async () => {
    const questions = section(await readFile(PLAYBOOK, "utf8"), "Questions");
    for (const term of [".fx/question.yaml", "blocks", "recommended", "why"]) {
      expect(questions, term).toContain(term);
    }
  });

  it("REQ-007/S-5/AC-5 Never forbids touching tests, suppressions, the full suite and commits", async () => {
    const never = section(await readFile(PLAYBOOK, "utf8"), "Never");
    for (const term of ["test", "suppression", "full suite", "commit"]) {
      expect(never, term).toContain(term);
    }
  });
});
