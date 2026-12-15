import { describe, expect, it } from "vitest";
import { storiesGated } from "../../../src/gate/request-specs.ts";
import type { Stage } from "../../../src/gate/required-items.ts";
import type { Problem } from "../../../src/spec/read.ts";
import type { GateRecord } from "../../../src/state/records.ts";

const REQ = ".factory/requests/REQ-010";
const REQUEST_FILE = `${REQ}/request.md`;
const RULE_FILE = ".factory/rules/CODE-002.md";

function storyFile(id: string): string {
  return `${REQ}/stories/${id}.md`;
}

function gateRecord(story: string, result: "pass" | "fail", at: string, fingerprints: Readonly<Record<string, string>>, stage: Stage = "specs"): GateRecord {
  return { at, level: "L1", stage, target: `REQ-010/${story}`, result, problems: [], fingerprints, overridden: false };
}

describe("REQ-028/S-1 every story of the request is gated", () => {
  it("REQ-028/S-1/AC-3 each story needs a valid passing specs gate", () => {
    const current: Readonly<Record<string, string | undefined>> = {
      [REQUEST_FILE]: "r1",
      [RULE_FILE]: "c1",
      [storyFile("S-1")]: "s1",
      [storyFile("S-2")]: "s2",
      [storyFile("S-3")]: "s3-changed",
      [storyFile("S-4")]: "s4",
    };
    const records: GateRecord[] = [
      gateRecord("S-1", "pass", "2026-12-07T10:00:00.000Z", { [storyFile("S-1")]: "s1", [REQUEST_FILE]: "r1" }),
      gateRecord("S-2", "pass", "2026-12-07T10:01:00.000Z", { [storyFile("S-2")]: "s2" }),
      gateRecord("S-3", "pass", "2026-12-07T10:02:00.000Z", { [storyFile("S-3")]: "s3", [RULE_FILE]: "c1" }),
      gateRecord("S-2", "fail", "2026-12-07T10:03:00.000Z", { [storyFile("S-2")]: "s2" }),
      gateRecord("S-4", "pass", "2026-12-07T10:04:00.000Z", { [storyFile("S-4")]: "s4" }, "build"),
    ];
    const problems: Problem[] = storiesGated({ request: "REQ-010", stories: ["S-1", "S-2", "S-3", "S-4"], records, current });
    expect(problems.map((problem: Problem) => [problem.code, problem.path])).toEqual([
      ["STORY_NOT_GATED", storyFile("S-2")],
      ["UPSTREAM_CHANGED", storyFile("S-3")],
      ["STORY_NOT_GATED", storyFile("S-4")],
    ]);
    expect(problems.filter((problem: Problem) => problem.code === "STORY_NOT_GATED").map((problem: Problem) => problem.message)).toEqual([
      "S-2 has no passing specs gate",
      "S-4 has no passing specs gate",
    ]);
  });

  it("REQ-028/S-1/AC-3 stories whose passing gates are unchanged give no problem", () => {
    const current: Readonly<Record<string, string | undefined>> = { [storyFile("S-1")]: "s1", [storyFile("S-2")]: "s2" };
    const records: GateRecord[] = [
      gateRecord("S-1", "fail", "2026-12-07T10:00:00.000Z", { [storyFile("S-1")]: "s0" }),
      gateRecord("S-1", "pass", "2026-12-07T10:01:00.000Z", { [storyFile("S-1")]: "s1" }),
      gateRecord("S-2", "pass", "2026-12-07T10:02:00.000Z", { [storyFile("S-2")]: "s2" }),
    ];
    expect(storiesGated({ request: "REQ-010", stories: ["S-1", "S-2"], records, current })).toEqual([]);
  });

  it("REQ-028/S-1/AC-4 a request with no story file has no gate", () => {
    const problems: Problem[] = storiesGated({ request: "REQ-010", stories: [], records: [], current: {} });
    expect(problems.map((problem: Problem) => [problem.code, problem.message, problem.path])).toEqual([
      ["REQUEST_NO_STORIES", "REQ-010 has no story file", REQUEST_FILE],
    ]);
  });
});
