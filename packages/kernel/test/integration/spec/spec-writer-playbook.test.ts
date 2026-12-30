import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "spec-writer.md";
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

describe("REQ-007/S-6 the spec writer playbook", () => {
  it("REQ-007/S-6/AC-1 passes checkPlaybook with the spec writer header", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect(header["agent"]).toBe("spec-writer");
    expect(header["stage"]).toBe("specs");
    expect(header["tier"]).toBe("standard");
    expect(header["effort"]).toBe("medium");
  });

  it("REQ-007/S-6/AC-2 Steps states the story size and the AC shape", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["3 to 8 stories", "5 ACs", "7 predicted files", "Given", "When", "Then", "observable", "Level"]) {
      expect(steps, term).toContain(term);
    }
  });

  it("REQ-007/S-6/AC-3 Steps states the decisions and the gate", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["business_logic", "unit", "Existing tests to update", "checklists/specs-S-", "fx spec check", "the kernel runs every gate"]) {
      expect(steps, term).toContain(term);
    }
    expect(steps).not.toContain("fx gate");
  });

  it("Steps asks which tests and which earlier ACs a new refusal changes (UN-43)", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["adds a refusal", "starts the command line by its path", "ACs of the earlier stories"]) expect(steps, term).toContain(term);
  });

  it("REQ-007/S-6/AC-4 Never forbids statuses, vague results, REQ-010 and code", async () => {
    const never = section(await readFile(PLAYBOOK, "utf8"), "Never");
    for (const term of ["status", "correctly", "REQ-010", "code"]) {
      expect(never, term).toContain(term);
    }
  });
});

describe("REQ-028/S-5 the spec writer playbook leaves the gates to the kernel", () => {
  it("REQ-028/S-5/AC-6 the header is unchanged and Steps check the files without running a gate", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    expect(checkPlaybook({ fileName: FILE_NAME, text })).toEqual([]);
    const read = parseSpecText(text);
    const header = read.ok ? read.file.frontMatter : {};
    expect([header["agent"], header["stage"], header["tier"], header["effort"]]).toEqual(["spec-writer", "specs", "standard", "medium"]);
    const steps = section(text, "Steps");
    expect(steps).toContain("fx spec check .factory/requests/");
    expect(steps).toContain("the kernel runs every gate");
    expect(steps).not.toContain("fx gate specs");
    expect(steps).not.toContain("fx gate");
  });

  it("REQ-028/S-5/AC-6 Outputs list the request checklist and Never forbids rewriting request.md and links", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const outputs = section(text, "Outputs");
    const checklist = outputs.split("\n").find((line) => line.includes("checklists/specs.yaml"));
    expect(checklist, outputs).toBeDefined();
    for (const item of ["need-described", "scope-covered", "stories-gated", "rules-listed"]) expect(checklist, item).toContain(item);
    const never = section(text, "Never").split("\n");
    expect(
      never.some((line) => line.includes("request.md") && line.includes("## Stories")),
      never.join("\n"),
    ).toBe(true);
    expect(
      never.some((line) => /\blink\b/.test(line)),
      never.join("\n"),
    ).toBe(true);
  });
});
