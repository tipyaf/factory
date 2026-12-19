import { describe, expect, it } from "vitest";
import { requestStatus } from "../../../src/measure/status.ts";
import { BRANCH, facts, gate, MAIN, run, source, step } from "../../support/status-facts.ts";

const R = "REQ-010";
const S1 = `${R}/S-1`;
const S2 = `${R}/S-2`;
const S3 = `${R}/S-3`;
const URL = "https://github.com/example/factory/pull/10";

const T1 = "2026-12-10T10:00:00.000Z";
const T2 = "2026-12-10T11:00:00.000Z";
const T3 = "2026-12-10T12:00:00.000Z";
const T4 = "2026-12-10T13:00:00.000Z";
const T5 = "2026-12-10T14:00:00.000Z";
const TIP = "2026-12-11T09:00:00.000Z";

const specsGates = [gate(T1, R), gate(T1, S1), gate(T1, S2)];
const specsRuns = [run({ runId: "run-a", target: R, step: "verify", cost: 0.5 }), run({ runId: "run-b", target: S1, step: "verify", cost: 0.25 })];
const landedOnBranch = [step(T1, S1, "started"), step(T2, S1, "landed"), step(T2, S2, "started"), step(T3, S2, "landed"), step(T4, R, "request_checked", { result: "pass" })];

const nine = {
  a: facts({ requests: { [R]: { folder: false } } }),
  b: facts({ requests: { [R]: { wave: "W2" } }, sources: [source(MAIN, true, { gates: specsGates })] }),
  c: facts({ requests: { [R]: {} }, sources: [source(MAIN, true), source(BRANCH, false, { steps: [step(T2, S1, "started")] })] }),
  d: facts({ requests: { [R]: {} }, branches: { [R]: [{ name: BRANCH, tip: TIP }] } }),
  e: facts({ requests: { [R]: {} }, sources: [source(MAIN, true), source(BRANCH, false, { steps: landedOnBranch })] }),
  f: facts({ requests: { [R]: {} }, sources: [source(MAIN, true), source(BRANCH, false, { steps: [...landedOnBranch, step(T5, R, "pr_opened", { url: URL })] })] }),
  g: facts({ requests: { [R]: {} }, sources: [source(MAIN, true, { steps: [step(T1, S1, "landed"), step(T3, S2, "landed")] })] }),
  h: facts({ requests: { [R]: { wave: "W0" } }, reviews: ["W0"] }),
  i: facts({ requests: { [R]: { wave: "W2" } }, sources: [source(MAIN, true, { gates: specsGates, runs: specsRuns })], reviews: ["W2"] }),
};

describe("requestStatus", () => {
  it("REQ-044/S-3/AC-1 each of the nine requests takes the state and reason of its deciding fact", () => {
    const got = Object.values(nine).map((f) => {
      const status = requestStatus(f, R);
      return [status.state, status.reason].join(" ");
    });

    expect(got).toEqual([
      "planned no-request-folder",
      "specified request-folder",
      "building story-started",
      "building integration-branch",
      "built request-checked",
      "pr_open pr-opened",
      "merged landed-on-main",
      "merged wave-reviewed-before-records",
      "specified request-folder",
    ]);
  });

  it("REQ-044/S-3/AC-1 the state carries the time of its deciding fact, and pr_open its url", () => {
    expect(requestStatus(nine.b, R).since).toBeNull();
    expect(requestStatus(nine.c, R).since).toBe(T2);
    expect(requestStatus(nine.d, R).since).toBe(TIP);
    expect(requestStatus(nine.e, R).since).toBe(T4);
    expect(requestStatus(nine.f, R).since).toBe(T5);
    expect(requestStatus(nine.f, R).url).toBe(URL);
    expect(requestStatus(nine.g, R).since).toBe(T3);
  });

  it("REQ-044/S-3/AC-1 gate and run records of the specs keep a request out of the reviewed-wave rule", () => {
    const gatesOnly = facts({ requests: { [R]: { wave: "W2" } }, sources: [source(MAIN, true, { gates: [gate(T1, S1)] })], reviews: ["W2"] });
    const runsOnly = facts({ requests: { [R]: { wave: "W2" } }, sources: [source(BRANCH, false, { runs: [run({ runId: "run-c", target: S1, step: "verify", cost: 0.5 })] })], reviews: ["W2"] });

    expect(requestStatus(gatesOnly, R).state).toBe("specified");
    expect(requestStatus(runsOnly, R).state).toBe("specified");
  });

  it("REQ-044/S-3/AC-2 every story landed on a branch only and a latest failed check is building with the check remaining", () => {
    const f = facts({
      requests: { [R]: {} },
      sources: [source(MAIN, true), source(BRANCH, false, { steps: [...landedOnBranch, step(T5, R, "request_checked", { result: "fail" })] })],
    });

    const status = requestStatus(f, R);

    expect(status.state).toBe("building");
    expect(status.remaining).toEqual(["request check"]);
  });

  it("REQ-044/S-3/AC-2 a landed story restarted on the main branch is not merged and is remaining", () => {
    const f = facts({
      requests: { [R]: {} },
      sources: [source(MAIN, true, { steps: [step(T1, S1, "landed"), step(T2, S2, "landed"), step(T3, S1, "restarted")] })],
    });

    const status = requestStatus(f, R);

    expect(status.state).not.toBe("merged");
    expect(status.remaining).toContain("S-1");
    expect(status.done).toBe(1);
  });

  it("REQ-044/S-3/AC-2 the latest check is the latest by time, whatever the source it comes from", () => {
    const other = "refs/remotes/origin/fx/REQ-010/integration";
    const f = facts({
      requests: { [R]: {} },
      sources: [
        source(MAIN, true),
        source(other, false, { steps: [step(T5, R, "request_checked", { result: "fail" })] }),
        source(BRANCH, false, { steps: landedOnBranch }),
      ],
    });

    const status = requestStatus(f, R);

    expect(status.state).toBe("building");
    expect(status.remaining).toEqual(["request check"]);
  });

  it("REQ-044/S-3/AC-3 work, activity, tokens and cost count each record once", () => {
    const steps = [step(T1, S1, "started"), step(T2, S1, "landed"), step(T3, S2, "started"), step(T4, S2, "landed"), step(T5, S3, "started")];
    const shared = run({ runId: "run-1", target: S1, step: "green", tokens: 10, cost: 1 });
    const f = facts({
      requests: { [R]: { stories: ["S-1", "S-2", "S-3"] }, "REQ-910": {} },
      sources: [
        source(MAIN, true, { steps, runs: [shared, run({ runId: "run-2", target: S2, step: "verify", tokens: 100, cost: 2 })] }),
        source(BRANCH, false, {
          steps,
          runs: [shared, run({ runId: "run-3", target: S3, step: "red", tokens: 1000, cost: null }), run({ runId: "run-4", target: "REQ-910/S-1", step: "green", tokens: 7, cost: 8 })],
        }),
      ],
      branches: { [R]: [{ name: BRANCH, tip: TIP }] },
    });

    const status = requestStatus(f, R);

    expect(status.expected).toBe(3);
    expect(status.done).toBe(2);
    expect(status.remaining[0]).toBe("S-3");
    expect(status.lastActivity).toBe(TIP);
    expect(status.tokens).toBe(5 * (10 + 100 + 1000));
    expect(status.costUsd).toBe(3);
    expect(status.buildUsd).toBe(1);
  });

  it("REQ-044/S-3/AC-3 a request with no record and no branch has no activity and nothing counted", () => {
    const f = facts({
      requests: { [R]: { stories: ["S-1", "S-2", "S-3"] }, "REQ-910": {} },
      sources: [source(MAIN, true, { steps: [step(T1, "REQ-910/S-1", "landed")], runs: [run({ runId: "run-5", target: "REQ-910", step: "green", tokens: 3, cost: 4 })] })],
    });

    const status = requestStatus(f, R);

    expect(status.expected).toBe(3);
    expect(status.done).toBe(0);
    expect(status.remaining).toEqual(["S-1", "S-2", "S-3"]);
    expect(status.lastActivity).toBeNull();
    expect(status.tokens).toBe(0);
    expect(status.costUsd).toBe(0);
    expect(status.buildUsd).toBe(0);
  });

  it("REQ-044/S-3/AC-1 (j) a story landed, restarted and landed again on main is merged at its latest landing, whatever earlier landing a branch holds", () => {
    const between = "2026-12-10T11:30:00.000Z";
    const f = facts({
      requests: { [R]: { stories: ["S-1"] } },
      sources: [
        source(MAIN, true, { steps: [step(T1, S1, "landed"), step(T2, S1, "restarted"), step(T3, S1, "landed")] }),
        source(BRANCH, false, { steps: [step(between, S1, "landed")] }),
      ],
    });

    const status = requestStatus(f, R);

    expect([status.state, status.reason].join(" ")).toBe("merged landed-on-main");
    expect(status.since).toBe(T3);
  });

  it("REQ-044/S-3/AC-3 records of a target under the request that is not one of its stories count for nothing", () => {
    const S9 = `${R}/S-9`;
    const f = facts({
      requests: { [R]: { wave: "W0", stories: ["S-1"] } },
      sources: [source(MAIN, true, { steps: [step(T1, S9, "started")], runs: [run({ runId: "run-9", target: S9, step: "green", tokens: 2, cost: 5 })] })],
      reviews: ["W0"],
    });

    const status = requestStatus(f, R);

    expect(status.tokens).toBe(0);
    expect(status.costUsd).toBe(0);
    expect(status.buildUsd).toBe(0);
    expect(status.lastActivity).toBeNull();
    expect([status.state, status.reason].join(" ")).toBe("merged wave-reviewed-before-records");
  });
});
