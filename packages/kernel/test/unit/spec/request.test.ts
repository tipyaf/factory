import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { checkRequestSource } from "../../../src/spec/request.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const BASE = [
  "---", // 1
  "format: 1", // 2
  "id: REQ-002", // 3
  "type: feature", // 4
  "title: Demo request", // 5
  "wave: W0", // 6
  "components: [kernel]", // 7
  "---", // 8
  "## Need", // 9
  "Why it exists.", // 10
  "", // 11
  "## Scope", // 12
  "- Something.", // 13
  "", // 14
  "## Stories", // 15
  "- S-1 — First story", // 16
  "- S-2 — Second story", // 17
];

function check(lines: readonly string[], storyFiles: readonly string[] = ["S-1.md", "S-2.md"]): readonly Problem[] {
  return checkRequestSource({ folder: "REQ-002", text: lines.join("\n"), storyFiles }).problems;
}

function withCode(problems: readonly Problem[], code: string): readonly Problem[] {
  return problems.filter((problem) => problem.code === code);
}

describe("REQ-002/S-2 check request files", () => {
  it("REQ-002/S-2/AC-1 the delivered REQ-001 request has no problems", () => {
    const folder = join(repoRoot, ".factory", "requests", "REQ-001");
    const problems = checkRequestSource({
      folder: "REQ-001",
      text: readFileSync(join(folder, "request.md"), "utf8"),
      storyFiles: readdirSync(join(folder, "stories")),
    }).problems;
    expect(problems).toEqual([]);
  });

  it("REQ-002/S-2/AC-1 a minimal valid request has no problems", () => {
    const lines = [...BASE.slice(0, 7), "rules: [TST-001]", ...BASE.slice(7), "", "## Notes", "More."];
    expect(check(lines)).toEqual([]);
  });

  it("REQ-002/S-2/AC-2 unsupported format version", () => {
    const lines = BASE.map((line) => (line === "format: 1" ? "format: 2" : line));
    expect(withCode(check(lines), "FORMAT_UNSUPPORTED").map((problem) => problem.line)).toEqual([2]);
  });

  it("REQ-002/S-2/AC-3 missing and unknown keys", () => {
    const lines = BASE.map((line) => (line === "wave: W0" ? "owner: someone" : line));
    const problems = check(lines);
    const missing = withCode(problems, "KEY_MISSING");
    expect(missing).toHaveLength(1);
    expect(missing[0]?.message).toContain("wave");
    const unknown = withCode(problems, "UNKNOWN_KEY");
    expect(unknown).toHaveLength(1);
    expect(unknown[0]?.message).toContain("owner");
    expect(unknown[0]?.line).toBe(6);
  });

  it("REQ-002/S-2/AC-4 ID must match its folder", () => {
    const lines = BASE.map((line) => (line === "id: REQ-002" ? "id: REQ-009" : line));
    const mismatch = withCode(check(lines), "ID_MISMATCH");
    expect(mismatch.map((problem) => problem.line)).toEqual([3]);
  });

  it("REQ-002/S-2/AC-4 an ID with fewer than three digits is invalid", () => {
    const lines = BASE.map((line) => (line === "id: REQ-002" ? "id: REQ-02" : line));
    expect(withCode(check(lines), "ID_INVALID").map((problem) => problem.line)).toEqual([3]);
  });

  it("REQ-002/S-2/AC-5 sections in order", () => {
    const lines = [...BASE.slice(0, 11), ...BASE.slice(14), "", ...BASE.slice(11, 13)];
    // Need at 9, Stories at 12, Scope at 16.
    const order = withCode(check(lines), "SECTION_ORDER");
    expect(order.map((problem) => problem.line)).toEqual([12]);
  });

  it("REQ-002/S-2/AC-6 story list matches story files", () => {
    const mismatches = withCode(check(BASE, ["S-1.md", "S-3.md"]), "STORY_LIST_MISMATCH");
    expect(mismatches).toHaveLength(2);
    const listed = mismatches.find((problem) => problem.message.includes("S-2"));
    const unlisted = mismatches.find((problem) => problem.message.includes("S-3"));
    expect(listed?.message).toMatch(/no file/i);
    expect(unlisted?.message).toMatch(/not listed/i);
  });
});
