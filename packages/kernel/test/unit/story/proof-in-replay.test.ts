import { describe, expect, it } from "vitest";
import { proofInReplay } from "../../../src/story/review.ts";

const PATHS = { story: ["/a/W", "/private/a/W"], replay: ["/a/W.proofs", "/private/a/W.proofs"] };

describe("REQ-040/S-1 proofInReplay", () => {
  it("REQ-040/S-1/AC-2 changes the story worktree's paths to the replay worktree's", () => {
    expect(proofInReplay(`cat /a/W/x '/private/a/W/y' /a/W; ls "/a/W")`, PATHS)).toBe(
      `cat /a/W.proofs/x '/private/a/W.proofs/y' /a/W.proofs; ls "/a/W.proofs")`,
    );
  });

  it("REQ-040/S-1/AC-2 leaves the replay worktree, a sibling folder and a longer path unchanged", () => {
    const command = "cat /a/W.proofs/x /a/W-b/x /a/Wx /b/a/W/x";
    expect(proofInReplay(command, PATHS)).toBe(command);
  });
});
