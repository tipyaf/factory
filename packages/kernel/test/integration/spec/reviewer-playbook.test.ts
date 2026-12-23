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

describe("REQ-007/S-7 the reviewer playbook", () => {
  it("REQ-007/S-7/AC-1 passes checkPlaybook with the reviewer header", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect(header["agent"]).toBe("reviewer");
    expect(header["stage"]).toBe("build");
    expect(header["tier"]).toBe("frontier");
    expect(header["effort"]).toBe("high");
  });

  it("REQ-007/S-7/AC-2 Steps states how it attacks and proves", async () => {
    const steps = section(await readFile(PLAYBOOK, "utf8"), "Steps");
    for (const term of ["edge", "failure", "library defaults", "security", "concurrency", "exits non-zero", "8 findings"]) {
      expect(steps, term).toContain(term);
    }
  });

  it("REQ-007/S-7/AC-3 Outputs states the findings file", async () => {
    const outputs = section(await readFile(PLAYBOOK, "utf8"), "Outputs");
    for (const term of [".fx/review.yaml", "severity", "criterion", "rule", "proof", "command", "output"]) {
      expect(outputs, term).toContain(term);
    }
  });

  it("REQ-007/S-7/AC-4 Never forbids code changes, unproved findings and style", async () => {
    const never = section(await readFile(PLAYBOOK, "utf8"), "Never");
    for (const term of ["code", "tests", "proof", "style"]) {
      expect(never, term).toContain(term);
    }
  });
});

describe("REQ-057/S-3 the reviewer checks the cited security items", () => {
  it("REQ-057/S-3/AC-5 a Security section follows Never, says how to report an item and keeps the playbook valid", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    expect(checkPlaybook({ fileName: FILE_NAME, text })).toEqual([]);
    const headings = text.split("\n").filter((line) => line.startsWith("## "));
    expect(headings).toEqual(["## Mission", "## Inputs", "## Steps", "## Outputs", "## Never", "## Security"]);
    const security = section(text, "Security").replace(/\s+/g, " ");
    for (const term of ["SEC-nnn", "paths.security_checklist", ".factory/project.yaml", "criterion", "rule: SEC-nnn", "proof"]) {
      expect(security, term).toContain(term);
    }
    expect(security).toMatch(/title[^.]*starts with[^.]*\bid\b/i);
  });
});
