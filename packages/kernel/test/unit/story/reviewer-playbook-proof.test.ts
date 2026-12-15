import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const PLAYBOOK = new URL("../../../playbooks/reviewer.md", import.meta.url);

describe("REQ-041/S-2 the reviewer playbook on proofs", () => {
  it("REQ-041/S-2/AC-4 asks for self-contained proofs that cut no file by line numbers", async () => {
    const text = await readFile(PLAYBOOK, "utf8");
    expect(text).toContain("A proof is self-contained: its command creates every file it needs, under `$TMPDIR` or `.fx/proofs/`, and the kernel deletes `.fx/proofs/` after the review.");
    expect(text).toContain("A proof never cuts a file by line numbers (`sed -n 1,109p`, `head`, `tail`): it names tests by title and code by content, so it still holds after the fix moves lines.");
  });
});
