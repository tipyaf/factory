import { describe, expect, it } from "vitest";
import { MAIN } from "../../support/story-repo.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

describe("REQ-048/S-5 fx box ci on the command line", () => {
  it("REQ-048/S-5/AC-1 fx box ci without a full sha exits 2 with BOX_CI_USAGE on stderr and no toolchain refusal", async () => {
    for (const args of [["box", "ci"], ["box", "ci", "abc"]]) {
      const result = await run(process.execPath, [MAIN, ...args], repoRoot);
      const name = `fx ${args.join(" ")}`;
      expect(result.code, `${name}: ${result.stdout}${result.stderr}`).toBe(2);
      expect(result.stderr, name).toContain("BOX_CI_USAGE");
      expect(result.stderr, name).toContain("usage: fx box ci <sha> (a full 40-character commit sha)");
      expect(result.stderr, name).not.toContain("fx cannot run here");
    }
  });
});
