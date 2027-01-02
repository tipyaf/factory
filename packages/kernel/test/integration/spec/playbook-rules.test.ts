import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadPlaybook } from "../../../src/loop/red.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PLAYBOOKS = join(repoRoot, "packages", "kernel", "playbooks");
const CHECKLIST = join(repoRoot, "docs", "kernel", "attack-checklist.md");

/** The body of the `## <title>` section, up to the next level-2 heading. */
function section(text: string, title: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  expect(start, `section "${title}"`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

describe("REQ-043/S-6 the playbooks state the platform, fix-round and canary rules", () => {
  it("REQ-043/S-6/AC-1 the playbooks hold the rules and both playbooks load with no problem", async () => {
    const testAuthor = await readFile(join(PLAYBOOKS, "test-author.md"), "utf8");
    for (const term of [
      "run the linter and the type check on the test files you wrote",
      "write a canary test that tries to get past it",
      "Write a fixed temp path",
      "// needs-macos (",
    ]) {
      expect(testAuthor, term).toContain(term);
    }
    const fixRed = await readFile(join(PLAYBOOKS, "prompts", "fix-red.md"), "utf8");
    expect(fixRed).toContain("Do not write a new test with `it.each` or `test.each`");
    const reviewer = await readFile(join(PLAYBOOKS, "reviewer.md"), "utf8");
    expect(reviewer).toContain("a protection without one is a finding");
    expect(reviewer).toContain("docs/kernel/attack-checklist.md");
    for (const name of ["test-author", "reviewer"]) {
      const loaded = await loadPlaybook(name, undefined);
      expect(loaded.ok ? [] : loaded.problems, name).toEqual([]);
      expect(loaded.ok, name).toBe(true);
    }
  });

  it("REQ-043/S-6/AC-1 each rule sits in its section, not elsewhere in the playbook", async () => {
    const testAuthor = await readFile(join(PLAYBOOKS, "test-author.md"), "utf8");
    const steps = section(testAuthor, "Steps");
    expect(steps).toContain("run the linter and the type check on the test files you wrote");
    expect(steps).toContain("write a canary test that tries to get past it");
    const never = section(testAuthor, "Never");
    expect(never).toContain("Write a fixed temp path");
    expect(never).toContain("// needs-macos (");
    for (const word of ["`fails on Linux`", "`not on CI`", "`its macOS part`"]) {
      expect(never, word).toContain(word);
    }
    const reviewerSteps = section(await readFile(join(PLAYBOOKS, "reviewer.md"), "utf8"), "Steps");
    expect(reviewerSteps).toContain("a protection without one is a finding");
    expect(reviewerSteps).toContain("docs/kernel/attack-checklist.md");
    const fixRed = await readFile(join(PLAYBOOKS, "prompts", "fix-red.md"), "utf8");
    const existing = fixRed.indexOf("it(");
    const each = fixRed.indexOf("Do not write a new test with `it.each` or `test.each`");
    expect(existing, "the existing-tests paragraph names `it(`").toBeGreaterThanOrEqual(0);
    expect(each, "the it.each rule").toBeGreaterThan(existing);
  });
});

describe("REQ-043/S-6 the attack checklist", () => {
  const CLASSES = ["Links and TOCTOU", "Fallback paths", "Overrides", "Secrets readable by agents", "Fail-open"];

  it("REQ-043/S-6/AC-2 has a section with a Canary line for each of the five classes and the closing rule", async () => {
    const text = await readFile(CHECKLIST, "utf8");
    for (const title of CLASSES) {
      const body = section(text, title);
      const canary = body.split("\n").some((line) => line.trim().startsWith("Canary:"));
      expect(canary, `${title} has a line starting with "Canary:"`).toBe(true);
    }
    expect(text).toContain("every protection claim has one canary test");
  });
});
