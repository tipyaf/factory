import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { readDispute } from "../../../src/story/dispute.ts";

const PLAYBOOK = new URL("../../../playbooks/developer.md", import.meta.url);

function firstYamlBlockAfterDispute(text: string): string | undefined {
  const from = text.indexOf("dispute");
  if (from < 0) return undefined;
  const match = /^```yaml\n([\s\S]*?)^```/m.exec(text.slice(from));
  return match?.[1];
}

describe("REQ-041/S-1 the developer playbook's dispute example", () => {
  it("REQ-041/S-1/AC-3 the first yaml block after the word dispute is a valid dispute file", async () => {
    const block = firstYamlBlockAfterDispute(await readFile(PLAYBOOK, "utf8"));
    expect(block).toBeDefined();
    const result = readDispute(block ?? "");
    expect(result.problems).toEqual([]);
    expect(result.dispute?.criterion).toMatch(/^REQ-\d+\/S-\d+\/AC-\d+$/);
  });

  it("REQ-041/S-1/AC-3 the playbook says how to write the values", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    expect(text).toContain("Quote every text value; `format` is the number 1; `criterion` is the full AC ID alone.");
  });
});
