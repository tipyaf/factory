import { describe, expect, it } from "vitest";
import { DEFAULT_BOUNDS, DEFAULT_CONFIG, resolveConfig } from "../../context-guard.mjs";
import {
  DEFAULT_LOOP,
  WEIGHTS,
  compactSample,
  coordStamp,
  decideLoop,
  dedupeCompacts,
  freshAlerts,
  inputCost,
  markCopies,
  measureCompacts,
  measureHandoffs,
  median,
  nextState,
  optimalCompact,
  parseArgs,
  parseSession,
  renderAlerts,
  resolveLoop,
  turnCost,
} from "../../context-cost.mjs";

const T0 = Date.parse("2026-12-10T00:00:00Z");
const MIN = 60_000;
const DAY = 86_400_000;

type Usage = { input?: number; write1h?: number; write5m?: number; read?: number; output?: number };

function assistant(id: string, at: number, u: Usage, tools: { name: string; file_path?: string }[] = [], extra: Record<string, unknown> = {}): string {
  const write1h = u.write1h ?? 0;
  const write5m = u.write5m ?? 0;
  return JSON.stringify({
    type: "assistant",
    isSidechain: false,
    timestamp: new Date(at).toISOString(),
    message: {
      id,
      usage: {
        input_tokens: u.input ?? 0,
        cache_creation_input_tokens: write1h + write5m,
        cache_read_input_tokens: u.read ?? 0,
        output_tokens: u.output ?? 0,
        cache_creation: { ephemeral_1h_input_tokens: write1h, ephemeral_5m_input_tokens: write5m },
      },
      content: tools.map((t) => ({ type: "tool_use", name: t.name, input: t.file_path === undefined ? {} : { file_path: t.file_path } })),
    },
    ...extra,
  });
}

function boundary(uuid: string, at: number, preTokens: number): string {
  return JSON.stringify({ type: "system", subtype: "compact_boundary", uuid, timestamp: new Date(at).toISOString(), compactMetadata: { trigger: "manual", preTokens } });
}

function summary(chars: number): string {
  return JSON.stringify({ type: "user", isCompactSummary: true, message: { role: "user", content: "x".repeat(chars) } });
}

/** A compact at `pre` tokens, then a cold first request at `after` and `warm` warm requests growing by `growth`. */
function compactedSession(id: string, at: number, pre: number, after: number, warm: number, growth = 2000, summaryChars = 4000): string {
  const lines = [assistant(`${id}-a`, at - MIN, { read: pre }), boundary(`${id}-b`, at, pre), summary(summaryChars)];
  lines.push(assistant(`${id}-0`, at + MIN, { write1h: after }));
  for (let i = 1; i <= warm; i++) lines.push(assistant(`${id}-${String(i)}`, at + (i + 1) * MIN, { read: after + (i - 1) * growth, write1h: growth }));
  return lines.join("\n");
}

type Measure = ReturnType<typeof measureCompacts>[number];

function measure(over: Partial<Measure> = {}): Measure {
  return {
    uuid: "u",
    session: "session-1",
    at: T0,
    trigger: "manual",
    preTokens: 200_000,
    pct: 50,
    after: 100_000,
    summary: 4000,
    growth: 2000,
    firstCost: 200_000,
    freed: 100_000,
    cost: 100_000,
    saving: 300_000,
    net: 200_000,
    turns: 50,
    breakEven: 10,
    ...over,
  };
}

function measures(n: number, over: Partial<Measure> = {}): Measure[] {
  return Array.from({ length: n }, (_, i) => measure({ uuid: `u${String(i)}`, at: T0 + i * MIN, ...over }));
}

const NOW = T0 + DAY;
const session = (id: string, maxTokens: number, end = T0) => ({ id, end, maxTokens });

describe("parseSession", () => {
  it("keeps one turn per request, skips sidechains and empty usage, and splits the cache writes", () => {
    const text = [
      assistant("m1", T0, { input: 10, write1h: 300, write5m: 100, read: 1000, output: 50 }, [{ name: "Read" }]),
      assistant("m1", T0, { input: 10, write1h: 300, write5m: 100, read: 1000, output: 50 }, [{ name: "Bash" }]),
      assistant("m2", T0 + MIN, { read: 5000 }, [], { isSidechain: true }),
      assistant("m3", T0 + MIN, {}),
      "not json",
      "",
    ].join("\n");
    const s = parseSession("s", text);
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toEqual({ at: T0, input: 10, write5m: 100, write1h: 300, read: 1000, output: 50, ctx: 1410, tools: ["Read", "Bash"], messageId: "m1", copied: false });
    expect(s.start).toBe(T0);
  });

  it("records a compact with its summary size and the handoff file writes and reads", () => {
    const text = [
      assistant("m1", T0, { read: 1000 }, [{ name: "Write", file_path: "/u/factory-handoffs/task.md" }, { name: "Write", file_path: "/u/notes.md" }]),
      boundary("b1", T0 + MIN, 250_000),
      summary(800),
      assistant("m2", T0 + 2 * MIN, { write1h: 90_000 }, [{ name: "Read", file_path: "/u/factory-handoffs/task.md" }]),
    ].join("\n");
    const s = parseSession("s", text);
    expect(s.compacts).toEqual([{ uuid: "b1", at: T0 + MIN, trigger: "manual", preTokens: 250_000, turnIndex: 1, summaryChars: 800 }]);
    expect(s.handoffWrites).toEqual([{ path: "/u/factory-handoffs/task.md", at: T0, turnIndex: 0 }]);
    expect(s.handoffReads).toEqual([{ path: "/u/factory-handoffs/task.md", at: T0 + 2 * MIN, turnIndex: 1 }]);
  });

  it("marks the requests a fork copied, whatever order the transcripts come in", () => {
    // The fork copies the parent's first entries (same timestamps) and is created later; the
    // parent keeps running after the fork, so its transcript may be modified last.
    const parent = parseSession("parent", [assistant("m1", T0, { read: 100 }), assistant("m3", T0 + 5 * MIN, { read: 300 })].join("\n"));
    const fork = parseSession("fork", [assistant("m1", T0, { read: 100 }), assistant("m2", T0 + MIN, { read: 200 })].join("\n"));
    const ordered = markCopies([
      { session: fork, born: T0 + MIN },
      { session: parent, born: T0 },
    ]);
    expect(ordered.map((x) => x.id)).toEqual(["parent", "fork"]);
    expect(parent.turns.map((t) => t.copied)).toEqual([false, false]);
    expect(fork.turns.map((t) => t.copied)).toEqual([true, false]);
    const later = parseSession("later", assistant("m9", T0 - MIN, { read: 1 }));
    expect(markCopies([{ session: fork, born: 0 }, { session: later, born: T0 }]).map((x) => x.id)).toEqual(["later", "fork"]);
  });
});

describe("turnCost", () => {
  it("weighs each kind of token", () => {
    const t = { at: 0, input: 1000, write5m: 1000, write1h: 1000, read: 1000, output: 1000, ctx: 4000, tools: [], messageId: "", copied: false };
    expect(turnCost(t)).toBeCloseTo(1000 * (WEIGHTS.input + WEIGHTS.write5m + WEIGHTS.write1h + WEIGHTS.read + WEIGHTS.output));
    expect(inputCost(t)).toBeCloseTo(1000 * (WEIGHTS.input + WEIGHTS.write5m + WEIGHTS.write1h + WEIGHTS.read));
  });
});

describe("measureCompacts", () => {
  it("costs the summary and the cache rewrite, and saves the freed tokens on each later request", () => {
    const s = parseSession("s", compactedSession("s", T0, 200_000, 100_000, 3));
    const [m] = measureCompacts(s, 400_000);
    // cost = 200k × 0.1 + 1000 summary tokens × 5 + 100k × (2 − 0.1); saving = 100k × 0.1 × 4 requests
    expect(m).toMatchObject({ uuid: "s-b", preTokens: 200_000, pct: 50, after: 100_000, summary: 1000, growth: 2000, firstCost: 200_000, freed: 100_000 });
    expect(m?.cost).toBe(215_000);
    expect(m?.saving).toBe(40_000);
    expect(m?.net).toBe(-175_000);
    expect(m?.turns).toBe(4);
    expect(m?.breakEven).toBe(21.5);
  });

  it("costs the first request after a compact as measured: the part still read from the cache is not a rewrite", () => {
    const text = [boundary("b", T0, 200_000), summary(4000), assistant("a", T0 + MIN, { read: 40_000, write1h: 60_000 }), assistant("b", T0 + 2 * MIN, { read: 100_000 })].join("\n");
    const [m] = measureCompacts(parseSession("s", text), 400_000);
    // first request: 40k × 0.1 + 60k × 2 = 124k; cost = 200k × 0.1 + 1000 × 5 + 124k − 100k × 0.1
    expect(m?.firstCost).toBe(124_000);
    expect(m?.cost).toBe(139_000);
  });

  it("counts a request after a cold cache at the cache write weight", () => {
    const text = [boundary("b", T0, 200_000), summary(0), assistant("a", T0 + MIN, { write1h: 100_000 }), assistant("b", T0 + 90 * MIN, { write5m: 100_000 })].join("\n");
    const [m] = measureCompacts(parseSession("s", text), 400_000);
    expect(m?.saving).toBe(100_000 * WEIGHTS.read + 100_000 * WEIGHTS.write5m);
  });

  it("measures only compacts followed by a request, each up to the next compact", () => {
    const text = [boundary("b1", T0, 200_000), assistant("a", T0 + MIN, { write1h: 100_000 }), boundary("b2", T0 + 2 * MIN, 150_000)].join("\n");
    const out = measureCompacts(parseSession("s", text), 400_000);
    expect(out.map((m) => [m.uuid, m.turns])).toEqual([["b1", 1]]);
    expect(out[0]?.growth).toBeNaN();
  });

  it("reads a context above the window as a large-window session", () => {
    const [m] = measureCompacts(parseSession("s", compactedSession("s", T0, 750_000, 100_000, 2)), 400_000);
    expect(m?.pct).toBe(75);
  });
});

describe("measureHandoffs", () => {
  const path = "/u/factory-handoffs/task.md";
  const old = parseSession(
    "old",
    [
      assistant("o1", T0, { read: 200_000, output: 100 }),
      assistant("o2", T0 + MIN, { read: 230_000, output: 2000 }, [{ name: "Write", file_path: path }]),
      assistant("o3", T0 + 2 * MIN, { read: 240_000 }),
    ].join("\n"),
  );
  const resumed = parseSession(
    "new",
    [
      assistant("n1", T0 + 10 * MIN, { write1h: 80_000 }, [{ name: "Read", file_path: path }]),
      assistant("n2", T0 + 11 * MIN, { read: 80_000, write1h: 10_000 }, [{ name: "Bash" }]),
      assistant("n3", T0 + 12 * MIN, { read: 90_000, write1h: 10_000 }, [{ name: "Edit", file_path: "/repo/a.ts" }]),
      assistant("n4", T0 + 13 * MIN, { read: 100_000 }),
    ].join("\n"),
  );

  it("links the writer to the session that reads the file first, and costs write and reorientation", () => {
    const [h] = measureHandoffs([old, resumed], 400_000);
    const writeCost = 230_000 * WEIGHTS.read + 2000 * WEIGHTS.output;
    const reorient = 80_000 * WEIGHTS.write1h + (80_000 * WEIGHTS.read + 10_000 * WEIGHTS.write1h);
    expect(h).toMatchObject({ from: "old", to: "new", path, endTokens: 240_000, pct: 60, after: 100_000, freed: 140_000, reorientTurns: 2, turns: 2 });
    expect(h?.writeCost).toBe(Math.round(writeCost));
    expect(h?.reorientCost).toBe(Math.round(reorient));
    expect(h?.saving).toBe(140_000 * WEIGHTS.read * 2);
  });

  it("ignores a file read late in a session, read before it was written, or written by the same session", () => {
    const late = parseSession(
      "late",
      [...Array.from({ length: 6 }, (_, i) => assistant(`l${String(i)}`, T0 + (10 + i) * MIN, { read: 1000 })), assistant("l9", T0 + 20 * MIN, { read: 1000 }, [{ name: "Read", file_path: path }])].join("\n"),
    );
    const early = parseSession("early", assistant("e1", T0 - MIN, { read: 1000 }, [{ name: "Read", file_path: path }]));
    const self = parseSession("self", [assistant("s1", T0, { read: 1000 }, [{ name: "Write", file_path: path }]), assistant("s2", T0 + MIN, { read: 1000 }, [{ name: "Read", file_path: path }])].join("\n"));
    expect(measureHandoffs([old, late, early], 400_000)).toEqual([]);
    expect(measureHandoffs([self], 400_000)).toEqual([]);
  });
});

describe("dedupeCompacts and compactSample", () => {
  it("counts a compact copied by a fork once, keeping the copy with the most requests after it", () => {
    const out = dedupeCompacts([measure({ uuid: "a", turns: 5 }), measure({ uuid: "a", turns: 9, session: "fork" }), measure({ uuid: "b" })]);
    expect(out.map((m) => [m.uuid, m.turns])).toEqual([
      ["a", 9],
      ["b", 50],
    ]);
  });

  it("takes the last days, or the latest compacts when there are too few", () => {
    const loop = { ...DEFAULT_LOOP, days: 1, minCompacts: 2 };
    const old = [measure({ uuid: "o1", at: NOW - 5 * DAY }), measure({ uuid: "o2", at: NOW - 4 * DAY }), measure({ uuid: "o3", at: NOW - 3 * DAY })];
    expect(compactSample(old, loop, NOW).map((m) => m.uuid)).toEqual(["o3", "o2"]);
    const recent = [...old, measure({ uuid: "r1", at: NOW - 1000 }), measure({ uuid: "r2", at: NOW - 2000 })];
    expect(compactSample(recent, loop, NOW).map((m) => m.uuid)).toEqual(["r1", "r2"]);
  });
});

describe("optimalCompact", () => {
  it("places the cheapest threshold at after + √(2·growth·(output·summary + first request) / read)", () => {
    const opt = optimalCompact([measure({ firstCost: 124_000 })], 400_000);
    const fixed = 5 * 4000 + 124_000;
    const x = Math.sqrt((2 * 2000 * fixed) / 0.1);
    expect(opt?.tokens).toBe(Math.round(100_000 + x));
    expect(opt?.pct).toBe(Math.round(((100_000 + x) * 1000) / 400_000) / 10);
    const best = opt?.perTurn(opt.tokens) ?? 0;
    expect(opt?.perTurn(140_000)).toBeGreaterThan(best);
    expect(opt?.perTurn(260_000)).toBeGreaterThan(best);
    expect(opt?.perTurn(90_000)).toBe(Infinity);
    // read·(after + x/2) + read·growth + growth·F/x, read·growth counted once
    expect(opt?.perTurn(200_000)).toBe(Math.round(0.1 * (100_000 + 50_000) + 0.1 * 2000 + (2000 * fixed) / 100_000));
  });

  it("gives no optimum without a measured growth", () => {
    expect(optimalCompact([measure({ growth: NaN })], 400_000)).toBeNull();
    expect(optimalCompact([], 400_000)).toBeNull();
  });
});

describe("decideLoop", () => {
  const config = resolveConfig(DEFAULT_CONFIG, {}, DEFAULT_BOUNDS);
  const loop = DEFAULT_LOOP;
  const sessions = [session("s", 100_000)];
  // optimum ≈ 16 %, 35 % and 72 % of a 400k window
  const low = { after: 50_000, summary: 1000, growth: 100, firstCost: 100_000 };
  const at35 = { after: 100_000, summary: 0, growth: 400, firstCost: 200_000 };
  const high = { after: 150_000, summary: 5000, growth: 3000, firstCost: 300_000 };

  it("changes nothing with fewer compacts than the minimum", () => {
    const r = decideLoop({ compacts: measures(4, low), handoffs: [], sessions }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.patch).toBeNull();
    expect(r.recommendation).toContain("fewer than the 5");
  });

  it("goes handoff-only and alerts when compacts cost more than they save", () => {
    const r = decideLoop({ compacts: measures(5, { cost: 300_000, saving: 100_000 }), handoffs: [], sessions }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.patch).toEqual({ mode: "handoff-only" });
    expect(r.history).toMatchObject({ from: { mode: "compact" }, to: { mode: "handoff-only" }, at: new Date(NOW).toISOString() });
    expect(r.history?.figures["compactNet"]).toBe(-1_000_000);
    expect(r.decision).toMatch(/^mode compact→handoff-only: compacts cost more than they save/);
    expect(r.alerts.map((a) => a.key)).toContain("compacts-unprofitable");
  });

  it("moves the compact threshold one step towards the optimum, compactLate with it", () => {
    const down = decideLoop({ compacts: measures(5, low), handoffs: [], sessions }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(down.patch).toEqual({ compact: 30, compactLate: 40 });
    expect(down.decision).toMatch(/^compact 35→30, compactLate 45→40: optimum 1\d\.\d %/);
    const up = decideLoop({ compacts: measures(5, high), handoffs: [], sessions }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(up.patch).toEqual({ compact: 40, compactLate: 50 });
  });

  it("keeps the threshold within half a step of the optimum", () => {
    const r = decideLoop({ compacts: measures(5, at35), handoffs: [], sessions }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.patch).toBeNull();
    expect(r.figures["optimumPct"]).toBe(35);
    expect(r.recommendation).toMatch(/^keep compacts at 35 %/);
  });

  it("never leaves the bounds: a refused move is an alert", () => {
    const atMin = resolveConfig(DEFAULT_CONFIG, { compact: 30, compactLate: 40 }, DEFAULT_BOUNDS);
    const r = decideLoop({ compacts: measures(5, low), handoffs: [], sessions }, atMin, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.patch).toBeNull();
    expect(r.alerts.map((a) => a.key)).toContain("bound:compact-min");
    const atMax = resolveConfig(DEFAULT_CONFIG, { compact: 50, compactLate: 55 }, DEFAULT_BOUNDS);
    const r2 = decideLoop({ compacts: measures(5, high), handoffs: [], sessions }, atMax, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r2.patch).toBeNull();
    expect(r2.alerts.map((a) => a.key)).toContain("bound:compact-max");
    const nearMax = resolveConfig(DEFAULT_CONFIG, { compact: 48 }, DEFAULT_BOUNDS);
    const r3 = decideLoop({ compacts: measures(5, high), handoffs: [], sessions }, nearMax, DEFAULT_BOUNDS, { ...loop, step: 5 }, [], NOW);
    expect(r3.patch).toMatchObject({ compact: 50 });
    const merged = resolveConfig(DEFAULT_CONFIG, r3.patch, DEFAULT_BOUNDS);
    expect(merged.compact).toBe(50);
    expect(merged.compactLate).toBeLessThanOrEqual(merged.handoff);
    expect(merged.stop).toBe(60);
  });

  it("goes back to compacts, with an alert, after 14 days of handoff-only with no handoff measured", () => {
    const handoffOnly = resolveConfig(DEFAULT_CONFIG, { mode: "handoff-only" }, DEFAULT_BOUNDS);
    const entered = (days: number) => [{ at: new Date(NOW - days * DAY).toISOString(), from: { mode: "compact" }, to: { mode: "handoff-only" }, reason: "", figures: {} }];
    const r = decideLoop({ compacts: [], handoffs: [], sessions }, handoffOnly, DEFAULT_BOUNDS, loop, entered(15), NOW);
    expect(r.patch).toEqual({ mode: "compact" });
    expect(r.alerts.map((a) => a.key)).toContain("handoff-only-no-data");
    expect(decideLoop({ compacts: [], handoffs: [], sessions }, handoffOnly, DEFAULT_BOUNDS, loop, entered(10), NOW).patch).toBeNull();
    const set = decideLoop({ compacts: [], handoffs: [], sessions }, handoffOnly, DEFAULT_BOUNDS, loop, [], NOW);
    expect(set.patch).toBeNull();
    expect(set.recommendation).toContain("set by hand");
  });

  it("re-enables compacts after a week of handoff-only when handoffs cost more than they save", () => {
    const handoffOnly = resolveConfig(DEFAULT_CONFIG, { mode: "handoff-only" }, DEFAULT_BOUNDS);
    const losing = [{ from: "a", to: "b", path: "p", at: NOW - DAY, endTokens: 0, pct: 0, after: 0, freed: 0, writeCost: 0, reorientCost: 0, reorientTurns: 0, cost: 300_000, saving: 100_000, net: -200_000, turns: 3, breakEven: 1 }];
    const entered = (days: number) => [{ at: new Date(NOW - days * DAY).toISOString(), from: { mode: "compact" }, to: { mode: "handoff-only" }, reason: "", figures: {} }];
    const r = decideLoop({ compacts: [], handoffs: losing, sessions }, handoffOnly, DEFAULT_BOUNDS, loop, entered(8), NOW);
    expect(r.patch).toEqual({ mode: "compact" });
    expect(r.decision).toMatch(/^mode handoff-only→compact: handoff-only for 8 days/);
    expect(decideLoop({ compacts: [], handoffs: losing, sessions }, handoffOnly, DEFAULT_BOUNDS, loop, entered(3), NOW).patch).toBeNull();
    expect(decideLoop({ compacts: [], handoffs: losing, sessions }, handoffOnly, DEFAULT_BOUNDS, loop, [], NOW).patch).toBeNull();
  });

  it("alerts per session above the stop and per costly compact, grouped in one line each, only those after the last run", () => {
    const many = [session("a1111111", 300_000), session("b2222222", 200_000), session("c3333333", 250_000, T0 - 3 * DAY)];
    const costly = [...measures(5, { cost: 100_000, saving: 900_000 }), measure({ uuid: "big", session: "dddddddd-x", cost: 1_000_000, saving: 9_000_000 })];
    const r = decideLoop({ compacts: costly, handoffs: [], sessions: many }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.alerts.map((a) => a.key)).toEqual(["over-stop:a1111111", "over-stop:c3333333", "costly-compact:big"]);
    const lines = renderAlerts(r.alerts);
    expect(lines[0]).toBe("2 sessions went above the 60 % stop: a1111111 75 %, c3333333 62.5 %");
    expect(lines[1]).toMatch(/^1 compacts cost over 2x the mean .*: dddddddd at 50 % cost 1000k$/);
    const later = decideLoop({ compacts: costly, handoffs: [], sessions: many }, config, DEFAULT_BOUNDS, loop, [], NOW, T0 + 1);
    expect(later.alerts.filter((a) => a.key.startsWith("over-stop") || a.key.startsWith("costly"))).toEqual([]);
  });

  it("alerts on missing data", () => {
    const r = decideLoop({ compacts: [], handoffs: [], sessions: [] }, config, DEFAULT_BOUNDS, loop, [], NOW);
    expect(r.alerts.map((a) => a.key)).toEqual(["no-data"]);
    expect(r.patch).toBeNull();
  });
});

describe("helpers", () => {
  it("sends an alert about the same session at most once in 7 days, across days, and prunes the state", () => {
    const alert = { key: "over-stop:a1111111", text: "a1111111 75 %", group: "g" };
    let state = nextState({ alerts: {} }, [alert], NOW, 7);
    expect(state).toEqual({ lastRunAt: new Date(NOW).toISOString(), alerts: { "over-stop:a1111111": new Date(NOW).toISOString() } });
    expect(freshAlerts([alert], state, NOW + DAY, 7)).toEqual([]);
    expect(freshAlerts([alert], state, NOW + 6 * DAY, 7)).toEqual([]);
    expect(freshAlerts([alert], state, NOW + 7 * DAY, 7)).toEqual([alert]);
    state = nextState(state, [], NOW + 8 * DAY, 7);
    expect(state.alerts).toEqual({});
  });

  it("renderAlerts names at most 5 items of a group", () => {
    const items = Array.from({ length: 7 }, (_, i) => ({ key: String(i), text: `s${String(i)}`, group: "sessions" }));
    expect(renderAlerts([{ key: "x", text: "plain" }, ...items])).toEqual(["plain", "7 sessions: s0, s1, s2, s3, s4, ..."]);
  });

  it("freshAlerts drops alerts already sent within the repeat window", () => {
    const alerts = [
      { key: "a", text: "" },
      { key: "b", text: "" },
      { key: "c", text: "" },
    ];
    const state = { alerts: { a: new Date(NOW - DAY).toISOString(), b: new Date(NOW - 8 * DAY).toISOString() } };
    expect(freshAlerts(alerts, state, NOW, 7).map((a) => a.key)).toEqual(["b", "c"]);
  });

  it("resolveLoop clamps the rules and keeps the defaults", () => {
    expect(resolveLoop(undefined)).toEqual(DEFAULT_LOOP);
    expect(resolveLoop({ days: 0, step: 99, minCompacts: "x" })).toMatchObject({ days: 1, step: 20, minCompacts: 5 });
  });

  it("median, coordStamp and parseArgs", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([Infinity, NaN])).toBeNaN();
    expect(coordStamp(Date.parse("2026-12-14T20:05:42Z"))).toBe("2026-12-14T20:05Z");
    expect(parseArgs(["--days", "3", "--json", "--apply", "--coord", "c.md", "--projects", "p", "--now", "2026-12-14T00:00:00Z"])).toEqual({
      days: 3,
      json: true,
      apply: true,
      coord: "c.md",
      projects: "p",
      now: Date.parse("2026-12-14T00:00:00Z"),
    });
    expect(() => parseArgs(["--bogus"])).toThrow("unknown argument");
  });
});
