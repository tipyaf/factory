import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BOUNDS,
  DEFAULT_CONFIG,
  DEFAULT_WINDOW,
  LARGE_WINDOW,
  bandFor,
  decide,
  effectiveBand,
  handoffDirFor,
  initialState,
  latestUsage,
  onSessionStart,
  percent,
  resolveBounds,
  resolveConfig,
  windowSize,
  WINDOW_LIMITS,
} from "../../context-guard.mjs";

const MAX_COMPACTS = DEFAULT_CONFIG.maxCompacts;

const DIR = "/work/factory-handoffs";

/** Feeds a series of percentages and returns the messages injected at each step. */
function feed(pcts: readonly number[], start = initialState()) {
  let state = start;
  const messages: (string | null)[] = [];
  for (const pct of pcts) {
    const result = decide(state, pct, DIR);
    state = result.state;
    messages.push(result.message);
  }
  return { state, messages };
}

function assistant(usage: Record<string, number>, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ type: "assistant", isSidechain: false, message: { model: "claude-opus-5-5", usage }, ...extra });
}

describe("bands (ADR-0069)", () => {
  it("maps the default thresholds 35, 45, 55 and 60 % to their bands", () => {
    expect([0, 34, 35, 44, 45, 54, 55, 59, 60, 100].map((pct) => bandFor(pct))).toEqual([
      "ok",
      "ok",
      "compact",
      "compact",
      "compact-late",
      "compact-late",
      "handoff",
      "handoff",
      "stop",
      "stop",
    ]);
  });

  it("turns a compact band into a handoff once the compacts are used up", () => {
    expect(effectiveBand(40, MAX_COMPACTS - 1)).toBe("compact");
    expect(effectiveBand(40, MAX_COMPACTS)).toBe("handoff");
    expect(effectiveBand(50, MAX_COMPACTS)).toBe("handoff");
    expect(effectiveBand(20, MAX_COMPACTS)).toBe("ok");
    expect(effectiveBand(70, MAX_COMPACTS)).toBe("stop");
  });
});

describe("once per band", () => {
  it("injects nothing below 35 %", () => {
    expect(feed([10, 20, 34]).messages).toEqual([null, null, null]);
  });

  it("injects once when a band is entered, not on later prompts in the same band", () => {
    const { messages } = feed([36, 38, 41, 44]);
    expect(messages[0]).toContain("compact band 35-45 %");
    expect(messages.slice(1)).toEqual([null, null, null]);
  });

  it("announces each higher band once", () => {
    const { messages } = feed([36, 46, 47, 56, 58, 61]);
    expect(messages[0]).toContain("compact band");
    expect(messages[1]).toContain("overdue");
    expect(messages[2]).toBeNull();
    expect(messages[3]).toContain("55 % or more");
    expect(messages[3]).toContain(`${DIR}/<task-name>.md`);
    expect(messages[4]).toBeNull();
    expect(messages[5]).toContain("Start no new work");
    expect(messages[5]).toContain("60 % or more, hard limit");
  });

  it("jumps straight to the highest band reached, without replaying the lower ones", () => {
    const { messages } = feed([20, 58]);
    expect(messages[1]).toContain("55 % or more");
    expect(messages[1]).not.toContain("compact band");
  });

  it("repeats the stop instruction every 5 points, not on every prompt", () => {
    const { messages } = feed([61, 63, 65, 66, 70]);
    expect(messages.map((m) => m !== null)).toEqual([true, false, false, true, false]);
  });

  it("re-arms a band after the context drops", () => {
    const { messages } = feed([40, 20, 40]);
    expect(messages[0]).not.toBeNull();
    expect(messages[1]).toBeNull();
    expect(messages[2]).not.toBeNull();
  });

  it("asks for a handoff instead of a fourth compact", () => {
    const start = { ...initialState(), compacts: MAX_COMPACTS };
    const { messages } = feed([36], start);
    expect(messages[0]).toContain(`all ${String(MAX_COMPACTS)} compacts used`);
    expect(messages[0]).toContain("handoff");
  });

  it("states the safe point and never asks to kill a command", () => {
    const { messages } = feed([36]);
    expect(messages[0]).toContain("no live background task or monitor");
    expect(messages[0]).toContain("never kill");
  });
});

describe("configuration", () => {
  it("uses the defaults when nothing is configured", () => {
    expect(resolveConfig(undefined, undefined, resolveBounds(undefined))).toEqual(DEFAULT_CONFIG);
  });

  it("lets the local file override the repository defaults", () => {
    const config = resolveConfig({ compact: 35 }, { compact: 40, mode: "handoff-only" }, DEFAULT_BOUNDS);
    expect(config.compact).toBe(40);
    expect(config.mode).toBe("handoff-only");
  });

  it("keeps every value inside the bounds, and the hard stop at 60 % at most", () => {
    const config = resolveConfig({}, { compact: 10, handoff: 70, stop: 90, maxCompacts: 9 }, DEFAULT_BOUNDS);
    expect(config).toMatchObject({ compact: 30, handoff: 55, stop: 60, maxCompacts: 3 });
    expect(resolveBounds({ stopMax: 80 }).stopMax).toBe(60);
    expect(resolveConfig({}, { compact: 60 }, DEFAULT_BOUNDS).compact).toBe(50);
  });

  it("never lets the local file set the window, and keeps the repository window in 200k-1M", () => {
    expect(resolveConfig({}, { window: 10_000_000 }, DEFAULT_BOUNDS).window).toBe(DEFAULT_WINDOW);
    expect(resolveConfig({}, { window: 100_000 }, DEFAULT_BOUNDS).window).toBe(DEFAULT_WINDOW);
    expect(resolveConfig({ window: 10_000_000 }, {}, DEFAULT_BOUNDS).window).toBe(WINDOW_LIMITS[1]);
    expect(resolveConfig({ window: 1000 }, {}, DEFAULT_BOUNDS).window).toBe(WINDOW_LIMITS[0]);
    expect(resolveConfig({ window: 200_000 }, {}, DEFAULT_BOUNDS).window).toBe(200_000);
  });

  it("never lets the stop drag the handoff below its lower bound", () => {
    expect(resolveConfig({}, { stop: 1 }, DEFAULT_BOUNDS)).toMatchObject({ stop: 50, handoff: 50, compact: 35 });
    expect(resolveConfig({}, { stop: 45 }, DEFAULT_BOUNDS)).toMatchObject({ stop: 50, handoff: 50 });
    expect(resolveConfig({}, { stop: 52, handoff: 55 }, DEFAULT_BOUNDS)).toMatchObject({ stop: 52, handoff: 52 });
    const all = resolveConfig({}, { stop: -5, handoff: 0, compact: 0, compactLate: 0 }, DEFAULT_BOUNDS);
    expect(all.handoff).toBeGreaterThanOrEqual(DEFAULT_BOUNDS.handoff[0]);
    expect(all.compact).toBeGreaterThanOrEqual(DEFAULT_BOUNDS.compact[0]);
  });

  it("keeps the bands in order", () => {
    const config = resolveConfig({}, { compact: 50, compactLate: 20, handoff: 50, stop: 50 }, DEFAULT_BOUNDS);
    expect(config.compact).toBeLessThanOrEqual(config.compactLate);
    expect(config.compactLate).toBeLessThanOrEqual(config.handoff);
    expect(config.handoff).toBeLessThanOrEqual(config.stop);
  });

  it("ignores garbage values and unknown modes", () => {
    const config = resolveConfig({ compact: "x", mode: "never" }, "not an object", resolveBounds([1, 2]));
    expect(config.compact).toBe(DEFAULT_CONFIG.compact);
    expect(config.mode).toBe("compact");
  });

  it("asks for a handoff instead of a compact in handoff-only mode", () => {
    const config = resolveConfig({}, { mode: "handoff-only" }, DEFAULT_BOUNDS);
    const result = decide(initialState(), 36, DIR, config);
    expect(result.state.lastBand).toBe("handoff");
    expect(result.message).toContain("handoff-only mode");
    expect(onSessionStart(initialState(), "compact", config).message).toContain("no compact left");
  });

  it("follows tuned thresholds", () => {
    const config = resolveConfig({}, { compact: 40, compactLate: 48, handoff: 52 }, DEFAULT_BOUNDS);
    expect(bandFor(39, config)).toBe("ok");
    expect(bandFor(40, config)).toBe("compact");
    expect(bandFor(52, config)).toBe("handoff");
    expect(decide(initialState(), 41, DIR, config).message).toContain("compact band 40-48 %");
  });
});

describe("session start", () => {
  it("counts a compact and re-arms the bands", () => {
    const before = { lastBand: "compact-late" as const, lastPct: 47, compacts: 1 };
    const { state, message } = onSessionStart(before, "compact");
    expect(state).toEqual({ lastBand: "ok", lastPct: 0, compacts: 2 });
    expect(message).toContain(`Compact 2/${String(MAX_COMPACTS)}`);
    expect(decide(state, 36, DIR).message).toContain(`compacts used 2/${String(MAX_COMPACTS)}`);
  });

  it("says when the last compact is used", () => {
    const { message } = onSessionStart({ ...initialState(), compacts: MAX_COMPACTS - 1 }, "compact");
    expect(message).toContain("no compact left");
  });

  it("resets the count on a clear or a new session, and keeps it on resume", () => {
    const used = { lastBand: "handoff" as const, lastPct: 57, compacts: 3 };
    expect(onSessionStart(used, "clear")).toEqual({ state: initialState(), message: null });
    expect(onSessionStart(used, "startup").state).toEqual(initialState());
    expect(onSessionStart(used, "resume")).toEqual({ state: used, message: null });
  });
});

describe("measure", () => {
  it("sums input and cache tokens of the latest main-chain assistant turn", () => {
    const jsonl = [
      assistant({ input_tokens: 1, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 5 }),
      JSON.stringify({ type: "user", message: { content: "hi" } }),
      assistant({ input_tokens: 2, cache_creation_input_tokens: 20, cache_read_input_tokens: 200, output_tokens: 7 }),
      assistant({ input_tokens: 9, cache_creation_input_tokens: 0, cache_read_input_tokens: 999 }, { isSidechain: true }),
      "not json",
      "",
    ].join("\n");
    expect(latestUsage(jsonl)).toEqual({ tokens: 222, model: "claude-opus-5-5" });
  });

  it("returns null when no usage is found", () => {
    expect(latestUsage("")).toBeNull();
    expect(latestUsage('{"type":"user"}\n{"type":"assistant","message":{"usage":{}}}')).toBeNull();
  });

  it("uses the configured window, the default otherwise, and a larger one when exceeded", () => {
    expect(windowSize(100_000, undefined)).toBe(DEFAULT_WINDOW);
    expect(windowSize(100_000, undefined, 300_000)).toBe(300_000);
    expect(windowSize(100_000, "200000")).toBe(200_000);
    expect(windowSize(100_000, "garbage")).toBe(DEFAULT_WINDOW);
    expect(windowSize(250_000, "200000")).toBe(LARGE_WINDOW);
    // An environment window outside 200k-1M is forced in: 200k never reads as 2 %.
    expect(windowSize(200_000, "10000000")).toBe(LARGE_WINDOW);
    expect(percent(200_000, windowSize(200_000, "10000000"))).toBe(20);
    expect(windowSize(150_000, "1000")).toBe(WINDOW_LIMITS[0]);
    expect(windowSize(100_000, undefined, 10_000_000)).toBe(WINDOW_LIMITS[1]);
    expect(percent(140_000, 400_000)).toBe(35);
    expect(percent(139_999, 400_000)).toBe(34);
  });

  it("puts handoffs next to the main checkout, also from a worktree", () => {
    expect(handoffDirFor(join("/dev", "factory"), undefined)).toBe(join("/dev", "factory-handoffs"));
    expect(handoffDirFor(join("/dev", "factory", ".claude", "worktrees", "x-1"), undefined)).toBe(join("/dev", "factory-handoffs"));
    expect(handoffDirFor("/dev/factory", "/elsewhere")).toBe("/elsewhere");
  });
});
