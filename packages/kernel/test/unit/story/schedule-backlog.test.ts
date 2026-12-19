import { describe, expect, it } from "vitest";
import { parseBacklog, rankOrder } from "../../../src/story/schedule-world.ts";

const REQUESTS = ["REQ-001", "REQ-002", "REQ-003", "REQ-004", "REQ-005"];

function lines(...items: string[]): string {
  return [...items, ""].join("\n");
}

function codes(text: string | undefined): string[] {
  return parseBacklog(text, REQUESTS).problems.map((item: { code: string }) => item.code);
}

function single(text: string): { code: string; message: string; line: number } {
  const { problems } = parseBacklog(text, REQUESTS);
  expect(problems).toHaveLength(1);
  const [only] = problems;
  if (only === undefined) throw new Error("no problem");
  return { code: only.code, message: only.message, line: only.line };
}

describe("REQ-033/S-3 the backlog", () => {
  it("REQ-033/S-3/AC-1 no file, a full backlog and a format alone have no problem and give the rank", () => {
    const none = parseBacklog(undefined, REQUESTS);
    const full = parseBacklog(lines("format: 1", "order: [REQ-004, REQ-002]", "after:", "  REQ-002: [REQ-004]", "  REQ-005: [REQ-001, REQ-004]"), REQUESTS);
    const bare = parseBacklog(lines("format: 1"), REQUESTS);
    expect(none.problems).toEqual([]);
    expect(full.problems).toEqual([]);
    expect(bare.problems).toEqual([]);
    expect(rankOrder(none.backlog, REQUESTS)).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-004", "REQ-005"]);
    expect(rankOrder(full.backlog, REQUESTS)).toEqual(["REQ-004", "REQ-002", "REQ-001", "REQ-003", "REQ-005"]);
    expect(rankOrder(bare.backlog, REQUESTS)).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-004", "REQ-005"]);
  });

  it("REQ-033/S-3/AC-1 the requests not ranked follow by number, whatever order they are given in", () => {
    const full = parseBacklog(lines("format: 1", "order: [REQ-004, REQ-002]"), REQUESTS);
    expect(full.problems).toEqual([]);
    expect(rankOrder(full.backlog, ["REQ-005", "REQ-003", "REQ-001", "REQ-004", "REQ-002"])).toEqual(["REQ-004", "REQ-002", "REQ-001", "REQ-003", "REQ-005"]);
  });

  it("REQ-033/S-3/AC-2 a backlog of the wrong format, key, shape or text gives one BACKLOG_FORMAT on line 1", () => {
    const texts = [
      lines("format: 2"),
      lines("format: 1", "rank: [REQ-001]"),
      lines("format: 1", "order: REQ-001"),
      lines("format: 1", "order: [REQ-1]"),
      lines("order: [REQ-001]"),
      lines("hello"),
      lines("a: ["),
    ];
    for (const text of texts) {
      const got = single(text);
      expect([got.code, got.line], text).toEqual(["BACKLOG_FORMAT", 1]);
    }
  });

  it("REQ-033/S-3/AC-2 an unknown request or a duplicate gives one problem on line 1", () => {
    expect(codes(lines("format: 1", "order: [REQ-009]"))).toEqual(["BACKLOG_UNKNOWN_REQUEST"]);
    expect(codes(lines("format: 1", "after:", "  REQ-009: [REQ-001]"))).toEqual(["BACKLOG_UNKNOWN_REQUEST"]);
    expect(codes(lines("format: 1", "order: [REQ-002, REQ-002]"))).toEqual(["BACKLOG_DUPLICATE"]);
    expect(single(lines("format: 1", "order: [REQ-009]")).line).toBe(1);
    expect(single(lines("format: 1", "order: [REQ-002, REQ-002]")).line).toBe(1);
  });

  it("REQ-033/S-3/AC-2 a cycle of three and a request that waits for itself give one BACKLOG_CYCLE", () => {
    const three = single(lines("format: 1", "after:", "  REQ-001: [REQ-002]", "  REQ-002: [REQ-003]", "  REQ-003: [REQ-001]"));
    expect(three).toEqual({ code: "BACKLOG_CYCLE", message: "requests wait for each other: REQ-001, REQ-002, REQ-003", line: 1 });
    const self = single(lines("format: 1", "after:", "  REQ-001: [REQ-001]"));
    expect(self).toEqual({ code: "BACKLOG_CYCLE", message: "requests wait for each other: REQ-001", line: 1 });
  });

  it("REQ-033/S-3/AC-2 an empty text is refused", () => {
    expect(codes("")).toEqual(["BACKLOG_FORMAT"]);
  });

  it("REQ-033/S-3/AC-3 every problem is reported, in the fixed order", () => {
    const text = lines(
      "format: 1",
      "order: [REQ-009, REQ-009, REQ-1]",
      "after:",
      "  REQ-001: [REQ-002]",
      "  REQ-002: [REQ-001]",
      "  REQ-003: [REQ-004]",
      "  REQ-004: [REQ-003]",
      "  REQ-010: [REQ-001]",
    );
    const { problems } = parseBacklog(text, REQUESTS);
    expect(problems.map((item: { code: string }) => item.code)).toEqual([
      "BACKLOG_FORMAT",
      "BACKLOG_UNKNOWN_REQUEST",
      "BACKLOG_UNKNOWN_REQUEST",
      "BACKLOG_DUPLICATE",
      "BACKLOG_CYCLE",
      "BACKLOG_CYCLE",
    ]);
    expect(problems.map((item: { line: number }) => item.line)).toEqual([1, 1, 1, 1, 1, 1]);
    const messages = problems.map((item: { message: string }) => item.message);
    expect(messages[0]).toContain("REQ-1");
    expect(messages[1]).toContain("REQ-009");
    expect(messages[2]).toContain("REQ-010");
    expect(messages[3]).toContain("REQ-009");
    expect(messages[4]).toBe("requests wait for each other: REQ-001, REQ-002");
    expect(messages[5]).toBe("requests wait for each other: REQ-003, REQ-004");
  });

  it("REQ-033/S-3/AC-3 an unknown request takes no part in a cycle", () => {
    const text = lines("format: 1", "after:", "  REQ-001: [REQ-009]", "  REQ-009: [REQ-001]");
    expect(codes(text)).toEqual(["BACKLOG_UNKNOWN_REQUEST"]);
  });
});
