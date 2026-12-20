import { describe, expect, it } from "vitest";
import { replayMacosList } from "../../../src/story/review.ts";

const A = "packages/kernel/test/integration/a.test.ts";
const B = "packages/kernel/test/integration/b.test.ts";
const LIST = `# macOS only\n${A}\n\n${B}\n# end\n`;

describe("REQ-049/S-4 a proof replay drops the macOS list entries of tests the replay tree does not hold", () => {
  it("REQ-049/S-4/AC-1 removes the entry whose file is missing and keeps every other line in order", () => {
    expect(replayMacosList(LIST, (path: string) => path === A)).toBe(`# macOS only\n${A}\n\n# end\n`);
  });

  it("REQ-049/S-4/AC-1 returns the text unchanged when every entry is present", () => {
    expect(replayMacosList(LIST, () => true)).toBe(LIST);
  });

  it("REQ-049/S-4/AC-1 returns a list with no entry unchanged and never asks about a comment", () => {
    const asked: string[] = [];
    const present = (path: string): boolean => {
      asked.push(path);
      return false;
    };
    expect(replayMacosList("# only a comment\n", present)).toBe("# only a comment\n");
    expect(asked).toEqual([]);
  });
});
