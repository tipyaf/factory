import { describe, expect, it } from "vitest";
import { computedOn, listedByVitest, lostFromMac, MACOS_CONFIG } from "../../support/mac-proof.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

describe("REQ-095/S-1 what the Mac proves", () => {
  // Each name that this test gives is a file that the Mac ran and would not run any more (REQ-095/S-2).
  it("REQ-095/S-1/AC-5 the record names the files that Vitest lists, and the computation finds the files of the list", async () => {
    const listed = await listedByVitest(repoRoot, MACOS_CONFIG);
    expect(await lostFromMac(repoRoot, listed)).toEqual([]);
    const { tests, problems } = await computedOn(repoRoot);
    expect(problems).toEqual([]);
    expect(tests.map(({ path }) => path).filter((path) => !listed.includes(path))).toEqual([]);
  });
});
