import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

async function readPlaybook(fileName: string): Promise<string> {
  return readFile(join(repoRoot, "packages", "kernel", "playbooks", fileName), "utf8");
}

describe("REQ-016/S-2 the playbooks state fail-before-code", () => {
  it("REQ-016/S-2/AC-2 the spec writer's playbook states the rule and the Notes line", async () => {
    const text = await readPlaybook("spec-writer.md");
    expect(checkPlaybook({ fileName: "spec-writer.md", text })).toEqual([]);
    expect(text).toContain("fail-before-code");
    expect(text).toContain("How each AC fails today");
  });

  it("REQ-016/S-2/AC-2 the verifier's playbook states the rule", async () => {
    const text = await readPlaybook("verifier.md");
    expect(checkPlaybook({ fileName: "verifier.md", text })).toEqual([]);
    expect(text).toContain("fail-before-code");
  });
});
