import { describe, expect, it } from "vitest";
import { attributeFailures } from "../../../src/story/request.ts";

const FILE = "packages/kernel/test/unit/square.test.ts";

describe("REQ-022/S-3 attributing the failing tests of a request", () => {
  it("REQ-022/S-3/AC-1 failing tests go to the story their AC ID names, the others stay unattributed", () => {
    const result = attributeFailures({
      request: "REQ-010",
      stories: ["REQ-010/S-1", "REQ-010/S-2"],
      failed: [
        { file: FILE, title: "REQ-010/S-2/AC-1 squares" },
        { file: FILE, title: "REQ-999/S-1/AC-2 lints the red" },
        { file: FILE, title: "REQ-010/S-1/AC-2 halves" },
        { file: FILE, title: "helper agrees" },
      ],
    });
    expect(result.attributed).toEqual({
      "REQ-010/S-1": [{ file: FILE, title: "REQ-010/S-1/AC-2 halves" }],
      "REQ-010/S-2": [{ file: FILE, title: "REQ-010/S-2/AC-1 squares" }],
    });
    expect(Object.keys(result.attributed)).toEqual(["REQ-010/S-1", "REQ-010/S-2"]);
    expect(result.unattributed).toEqual([
      { file: FILE, title: "REQ-999/S-1/AC-2 lints the red" },
      { file: FILE, title: "helper agrees" },
    ]);
  });

  it("REQ-022/S-3/AC-1 a title that only mentions an AC ID, names a story outside the request's stories or no AC number, is unattributed", () => {
    const failed = [
      { file: FILE, title: "helper for REQ-010/S-1/AC-1 doubles" },
      { file: FILE, title: "REQ-010/S-3/AC-1 cubes" },
      { file: FILE, title: "REQ-010/S-1/AC-ish helper" },
    ];
    const result = attributeFailures({ request: "REQ-010", stories: ["REQ-010/S-1", "REQ-010/S-2"], failed });
    expect(result.attributed).toEqual({});
    expect(result.unattributed).toEqual(failed);
  });

  it("REQ-022/S-3/AC-1 S-1 does not take the tests of S-10, and stories come in number order", () => {
    const result = attributeFailures({
      request: "REQ-010",
      stories: ["REQ-010/S-10", "REQ-010/S-1", "REQ-010/S-2"],
      failed: [
        { file: FILE, title: "REQ-010/S-10/AC-1 tens" },
        { file: FILE, title: "REQ-010/S-2/AC-12 twelves" },
        { file: FILE, title: "REQ-010/S-1/AC-1 doubles" },
      ],
    });
    expect(result.attributed).toEqual({
      "REQ-010/S-1": [{ file: FILE, title: "REQ-010/S-1/AC-1 doubles" }],
      "REQ-010/S-2": [{ file: FILE, title: "REQ-010/S-2/AC-12 twelves" }],
      "REQ-010/S-10": [{ file: FILE, title: "REQ-010/S-10/AC-1 tens" }],
    });
    expect(Object.keys(result.attributed)).toEqual(["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-10"]);
    expect(result.unattributed).toEqual([]);
  });
});
