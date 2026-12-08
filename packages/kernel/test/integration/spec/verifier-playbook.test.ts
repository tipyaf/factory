import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { parseSpecText, type Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FILE_NAME = "verifier.md";
const PLAYBOOK = join(repoRoot, "packages", "kernel", "playbooks", FILE_NAME);

describe("REQ-012/S-4 the verifier playbook", () => {
  it("REQ-012/S-4/AC-4 passes checkPlaybook with effort high and names both output files", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    const result: unknown = checkPlaybook({ fileName: FILE_NAME, text });
    const problems = Array.isArray(result) ? (result as Problem[]) : (result as { problems: readonly Problem[] }).problems;
    expect(problems).toEqual([]);
    const read = parseSpecText(text);
    expect(read.ok).toBe(true);
    const header = read.ok ? read.file.frontMatter : {};
    expect(header["agent"]).toBe("verifier");
    expect(header["effort"]).toBe("high");
    expect(text).toContain(".fx/diagnosis.yaml");
    expect(text).toContain(".fx/verdict.yaml");
  });
});
