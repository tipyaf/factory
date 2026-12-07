import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PLAYBOOKS = join(repoRoot, "packages", "kernel", "playbooks");

describe("REQ-007/S-1 the kernel's playbooks", () => {
  for (const fileName of ["test-author.md", "developer.md"]) {
    it(`REQ-007/S-1/AC-5 ${fileName} passes with effort medium`, async () => {
      const text = await readFile(join(PLAYBOOKS, fileName), "utf8");
      const result: unknown = checkPlaybook({ fileName, text });
      const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
      expect(problems).toEqual([]);
      const read = parseSpecText(text);
      expect(read.ok && read.file.frontMatter["effort"]).toBe("medium");
    });
  }
});
