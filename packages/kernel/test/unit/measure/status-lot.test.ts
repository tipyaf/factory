import { describe, expect, it } from "vitest";
import { inFlight, lotStatus } from "../../../src/measure/status.ts";
import { BRANCH, facts, gate, lot, MAIN, run, source, step } from "../../support/status-facts.ts";

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-10T11:00:00.000Z";
const T3 = "2026-12-10T12:00:00.000Z";
const T4 = "2026-12-10T13:00:00.000Z";
const URL = "https://github.com/example/factory/pull/11";

// Lot 2.0: REQ-010 merged, REQ-910 specified; lot 2.1: REQ-911 pr_open; lot 2.2: REQ-912 specified; lot 2.3: no request.
const plan = facts({
  lots: [lot("2.0", ["REQ-010", "REQ-910"]), lot("2.1", ["REQ-911"]), lot("2.2", ["REQ-912"]), lot("2.3", [])],
  requests: {
    "REQ-010": { stories: ["S-1"] },
    "REQ-910": { stories: ["S-1", "S-2"] },
    "REQ-911": { stories: ["S-1"] },
    "REQ-912": { stories: ["S-1"] },
  },
  sources: [
    source(MAIN, true, {
      steps: [step(T2, "REQ-010/S-1", "landed")],
      runs: [run({ runId: "run-1", target: "REQ-010/S-1", step: "green", tokens: 10, cost: 1 }), run({ runId: "run-2", target: "REQ-910", step: "verify", tokens: 100, cost: 2 })],
      gates: [gate(T1, "REQ-910"), gate(T1, "REQ-912")],
    }),
    source(BRANCH, false, {
      steps: [step(T1, "REQ-911/S-1", "started"), step(T2, "REQ-911/S-1", "landed"), step(T3, "REQ-911", "request_checked", { result: "pass" }), step(T4, "REQ-911", "pr_opened", { url: URL })],
      runs: [run({ runId: "run-3", target: "REQ-911/S-1", step: "red", tokens: 1000, cost: 4 })],
    }),
  ],
});

describe("lotStatus and inFlight", () => {
  it("REQ-044/S-3/AC-4 a lot takes its least advanced request, partly built when another is past specified", () => {
    const got = ["2.0", "2.1", "2.2", "2.3"].map((id) => {
      const status = lotStatus(plan, id);
      return `${id} ${String(status.state)} ${String(status.reason)}`;
    });

    expect(got).toEqual(["2.0 building partly-built", "2.1 pr_open pr-opened", "2.2 specified request-folder", "2.3 planned no-request"]);
  });

  it("REQ-044/S-3/AC-4 a lot sums its requests' work and cost and prefixes their remaining items", () => {
    const first = lotStatus(plan, "2.0");
    const second = lotStatus(plan, "2.1");
    const empty = lotStatus(plan, "2.3");

    expect([first.expected, first.done, first.tokens, first.costUsd, first.buildUsd, first.lastActivity]).toEqual([3, 1, 5 * 110, 3, 1, T2]);
    expect(first.remaining).toEqual(["REQ-910/S-1", "REQ-910/S-2"]);
    expect([second.expected, second.done, second.tokens, second.costUsd, second.buildUsd, second.lastActivity]).toEqual([1, 1, 5000, 4, 4, T4]);
    expect(second.remaining).toEqual(["REQ-911/merge"]);
    expect([empty.expected, empty.done, empty.tokens, empty.costUsd, empty.buildUsd, empty.lastActivity]).toEqual([0, 0, 0, 0, 0, null]);
    expect(empty.remaining).toEqual([]);
  });

  it("REQ-044/S-3/AC-4 in flight keeps the building to pr_open lots in plan order", () => {
    const statuses = ["2.0", "2.1", "2.2", "2.3"].map((id) => lotStatus(plan, id));

    expect(inFlight(statuses)).toEqual([statuses[0], statuses[1]]);
  });
});
