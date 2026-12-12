import { describe, expect, it } from "vitest";
import { amendedFiles } from "../../../src/story/amend.ts";

const S1 = ".factory/requests/REQ-010/stories/S-1.md";
const S2 = ".factory/requests/REQ-010/stories/S-2.md";
const BUILD = ".factory/requests/REQ-010/checklists/build-S-1.yaml";

describe("REQ-020/S-5 amended files", () => {
  it("REQ-020/S-5/AC-1 leaves out the files already committed on the destination", () => {
    expect(amendedFiles([S1, S2, BUILD], "REQ-010", [S1])).toEqual([S2]);
  });

  it("REQ-020/S-5/AC-1 amends nothing when every changed file is committed", () => {
    expect(amendedFiles([S1, S2, BUILD], "REQ-010", [S1, S2])).toEqual([]);
  });
});
