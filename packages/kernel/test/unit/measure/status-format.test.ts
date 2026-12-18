import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { LotStatus } from "../../../src/measure/status.ts";
import { formatInFlight } from "../../../src/measure/status-format.ts";

const HANDOFF = new URL("../../../../../docs/bootstrap/context-handoff.md", import.meta.url);
const T1 = "2026-12-10T10:00:00.000Z";

/** An in-flight lot state, with the request ids of its plan lot. */
type InFlightLot = LotStatus & { readonly requests: readonly string[] };

const work = { tokens: 10, costUsd: 1, buildUsd: 1 };

const building: InFlightLot = {
  lot: "2.1",
  requests: ["REQ-910"],
  state: "building",
  reason: "story-started",
  expected: 3,
  done: 1,
  remaining: ["REQ-910/S-2", "REQ-910/request check"],
  lastActivity: T1,
  ...work,
};

const built: InFlightLot = {
  lot: "2.2",
  requests: ["REQ-911", "REQ-912"],
  state: "built",
  reason: "request-checked",
  expected: 2,
  done: 2,
  remaining: [],
  lastActivity: null,
  ...work,
};

function lines(text: string): string[] {
  return text.trimEnd().split("\n");
}

function cells(row: string): string[] {
  return row
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
}

describe("formatInFlight", () => {
  it("REQ-044/S-4/AC-5 renders the header, the separator and one row per lot", () => {
    const out = lines(formatInFlight([building, built]));

    expect(out.slice(0, 2)).toEqual(["| Lot | Request | Session | Expected | Done | Remaining | Last activity (UTC) |", "|---|---|---|---|---|---|---|"]);
    expect(out.slice(2).map(cells)).toEqual([
      ["2.1", "REQ-910", "-", "3", "1", "REQ-910/S-2, REQ-910/request check", T1],
      ["2.2", "REQ-911, REQ-912", "-", "2", "2", "", "-"],
    ]);
  });

  it("REQ-044/S-4/AC-5 an empty list gives no lot in flight", () => {
    expect(formatInFlight([]).trimEnd()).toBe("no lot in flight");
  });

  it("REQ-044/S-4/AC-5 the header is the handoff document's header, byte for byte", async () => {
    const doc = await readFile(HANDOFF, "utf8");
    const section = doc.slice(doc.indexOf("## Orchestrator handoff\n"));
    const header = section.split("\n").find((text) => text.startsWith("|"));

    expect(header).toBeDefined();
    expect(lines(formatInFlight([building]))[0]).toBe(header);
  });
});
