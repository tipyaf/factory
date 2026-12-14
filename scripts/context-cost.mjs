// @ts-check
/**
 * Context cost (ADR-0069, "Cost loop"): what each compact and each handoff + clear really
 * cost and saved, read from the Claude Code transcripts of this repository, and a
 * recommendation in figures: keep the compacts, move the compact threshold, or go
 * handoff-only.
 *
 *   node scripts/context-cost.mjs [--days N] [--json] [--apply] [--coord <file>] [--projects <dir>] [--now <iso>]
 *
 * Without --apply it only reports. With --apply it may change the machine-local tuning file
 * (factory-context/context-guard.json), always inside the bounds of .claude/context-guard.json,
 * appends every change to factory-context/context-guard-history.jsonl, and appends one line per
 * decision or alert to the coordination log (`[context-cost] DECISION ...` / `ALERT ...`).
 *
 * Costs are in input-token equivalents (input 1, cache write 1.25 for 5 min or 2 for 1 h,
 * cache read 0.1, output 5): the subscription has no per-token price, so they compare, they
 * do not bill (ADR-0065). Plain JavaScript with no dependency, like the guard, so the
 * scheduled task may run it with any recent `node`.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { DEFAULT_CONFIG, localConfigPath, mainCheckout, resolveBounds, resolveConfig, windowSize } from "./context-guard.mjs";

/** Input-token equivalents of each kind of token. */
export const WEIGHTS = Object.freeze({ input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 });

/** The keys the loop may write to the local tuning file; `window` is never one of them. */
const TUNABLE = ["mode", "compact", "compactLate", "handoff", "stop", "maxCompacts", "stopRepeatStep"];

/** Characters per token, to estimate the size of a compact summary from its text. */
const CHARS_PER_TOKEN = 4;

/** Tools that only read: the first turns of a resumed session made of them are its reorientation. */
const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "Bash", "ToolSearch", "TodoWrite", "mcp__ccd_turn__update_plan"]);

/** A handoff file read in the first turns of a session means the session resumes from it. */
const RESUME_READ_MAX_TURN = 5;

/**
 * @typedef {{ days: number, minCompacts: number, lookbackDays: number, step: number,
 *   handoffOnlyMinDays: number, handoffOnlyNoDataDays: number, alertCostFactor: number, alertRepeatDays: number }} LoopRules
 */

/** @type {Readonly<LoopRules>} */
export const DEFAULT_LOOP = Object.freeze({
  days: 7,
  minCompacts: 5,
  lookbackDays: 30,
  step: 5,
  handoffOnlyMinDays: 7,
  handoffOnlyNoDataDays: 14,
  alertCostFactor: 2,
  alertRepeatDays: 7,
});

/**
 * @typedef {{ at: number, input: number, write5m: number, write1h: number, read: number, output: number,
 *   ctx: number, tools: string[], messageId: string, copied: boolean }} Turn
 * @typedef {{ uuid: string, at: number, trigger: string, preTokens: number, turnIndex: number, summaryChars: number }} CompactEvent
 * @typedef {{ path: string, at: number, turnIndex: number }} FileEvent
 * @typedef {{ id: string, start: number, turns: Turn[], compacts: CompactEvent[], handoffWrites: FileEvent[], handoffReads: FileEvent[] }} Session
 * @typedef {{ uuid: string, session: string, at: number, trigger: string, preTokens: number, pct: number, after: number,
 *   summary: number, growth: number, firstCost: number, freed: number, cost: number, saving: number, net: number,
 *   turns: number, breakEven: number }} CompactMeasure
 * @typedef {{ from: string, to: string, path: string, at: number, endTokens: number, pct: number, after: number,
 *   freed: number, writeCost: number, reorientCost: number, reorientTurns: number, cost: number, saving: number,
 *   net: number, turns: number, breakEven: number }} HandoffMeasure
 * @typedef {{ key: string, text: string, group?: string }} Alert
 * @typedef {{ at: string, from: Record<string, unknown>, to: Record<string, unknown>, reason: string, figures: Record<string, number> }} HistoryEntry
 * @typedef {{ lastRunAt?: string | undefined, alerts: Record<string, string> }} LoopState
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value */
function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** @param {unknown} value */
function time(value) {
  const t = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(t) ? t : 0;
}

/** @param {unknown} content */
function textLength(content) {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let n = 0;
  for (const block of content) if (isRecord(block) && typeof block["text"] === "string") n += block["text"].length;
  return n;
}

/** @param {string} path */
function isHandoffFile(path) {
  return /[\\/]factory-handoffs[\\/][^\\/]+\.md$/.test(path);
}

/**
 * One session's turns (main chain, one per API request, deduplicated by message id), compacts
 * and handoff file writes and reads, from the lines of its transcript.
 * @param {string} id
 * @param {string} jsonl
 * @returns {Session}
 */
export function parseSession(id, jsonl) {
  /** @type {Session} */
  const session = { id, start: 0, turns: [], compacts: [], handoffWrites: [], handoffReads: [] };
  /** @type {Map<string, Turn>} */
  const byMessage = new Map();
  /** @type {CompactEvent | null} */
  let pendingSummary = null;
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    /** @type {unknown} */
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(entry) || entry["isSidechain"] === true) continue;
    const at = time(entry["timestamp"]);
    if (session.start === 0 && at > 0) session.start = at;
    if (entry["type"] === "system" && entry["subtype"] === "compact_boundary") {
      const meta = isRecord(entry["compactMetadata"]) ? entry["compactMetadata"] : {};
      pendingSummary = {
        uuid: typeof entry["uuid"] === "string" ? entry["uuid"] : `${id}:${String(session.compacts.length)}`,
        at,
        trigger: typeof meta["trigger"] === "string" ? meta["trigger"] : "",
        preTokens: num(meta["preTokens"]),
        turnIndex: session.turns.length,
        summaryChars: 0,
      };
      session.compacts.push(pendingSummary);
      continue;
    }
    const message = entry["message"];
    if (!isRecord(message)) continue;
    if (entry["type"] === "user" && entry["isCompactSummary"] === true && pendingSummary !== null) {
      pendingSummary.summaryChars += textLength(message["content"]);
      pendingSummary = null;
      continue;
    }
    if (entry["type"] !== "assistant") continue;
    const usage = isRecord(message["usage"]) ? message["usage"] : {};
    const messageId = typeof message["id"] === "string" ? message["id"] : "";
    let turn = messageId === "" ? undefined : byMessage.get(messageId);
    if (turn === undefined) {
      const input = num(usage["input_tokens"]);
      const read = num(usage["cache_read_input_tokens"]);
      const written = num(usage["cache_creation_input_tokens"]);
      const split = isRecord(usage["cache_creation"]) ? usage["cache_creation"] : {};
      const write1h = Math.min(written, num(split["ephemeral_1h_input_tokens"]));
      const ctx = input + written + read;
      // A replayed or synthetic entry (after a compact) carries no usage: it is no request.
      if (ctx <= 0) continue;
      turn = { at, input, write5m: written - write1h, write1h, read, output: num(usage["output_tokens"]), ctx, tools: [], messageId, copied: false };
      session.turns.push(turn);
      if (messageId !== "") byMessage.set(messageId, turn);
    }
    const content = message["content"];
    if (!Array.isArray(content)) continue;
    const turnIndex = session.turns.indexOf(turn);
    for (const block of content) {
      if (!isRecord(block) || block["type"] !== "tool_use" || typeof block["name"] !== "string") continue;
      const name = block["name"];
      turn.tools.push(name);
      const input = isRecord(block["input"]) ? block["input"] : {};
      const path = typeof input["file_path"] === "string" ? input["file_path"] : "";
      if (!isHandoffFile(path)) continue;
      if (name === "Write" || name === "Edit" || name === "MultiEdit") session.handoffWrites.push({ path, at, turnIndex });
      else if (name === "Read") session.handoffReads.push({ path, at, turnIndex });
    }
  }
  return session;
}

/**
 * A forked or resumed session copies its parent's lines, and those requests were paid once.
 * Sessions are taken in the order they began (first entry; for a fork, which copies its
 * parent's first entries, the transcript created first), and a request already seen in an
 * earlier one is marked as copied. Sorts `items` in place.
 * @param {{ session: Session, born: number }[]} items
 * @returns {Session[]}
 */
export function markCopies(items) {
  items.sort((a, b) => a.session.start - b.session.start || a.born - b.born || (a.session.id < b.session.id ? -1 : 1));
  /** @type {Set<string>} */
  const seen = new Set();
  for (const { session } of items) {
    for (const t of session.turns) {
      if (t.messageId === "") continue;
      t.copied = seen.has(t.messageId);
      seen.add(t.messageId);
    }
  }
  return items.map((x) => x.session);
}

/**
 * Input-token equivalents of one request, without its output.
 * @param {Turn} t
 */
export function inputCost(t) {
  return t.input * WEIGHTS.input + t.write5m * WEIGHTS.write5m + t.write1h * WEIGHTS.write1h + t.read * WEIGHTS.read;
}

/**
 * Input-token equivalents of one request.
 * @param {Turn} t
 */
export function turnCost(t) {
  return inputCost(t) + t.output * WEIGHTS.output;
}

/** @param {Turn} t */
function writeWeight(t) {
  return t.write1h > t.write5m ? WEIGHTS.write1h : WEIGHTS.write5m;
}

/**
 * What one more token of prefix costs in this request: a cache read while the cache is warm,
 * a cache write when it went cold (the request read nothing from it).
 * @param {Turn} t
 */
function prefixWeight(t) {
  return t.read > 0 ? WEIGHTS.read : writeWeight(t);
}

/**
 * What the tokens a compact or a clear removed would have cost over the turns that followed:
 * the first one as a warm cache read, the next ones at their own prefix weight.
 * @param {readonly Turn[]} turns
 * @param {number} freed
 */
function savingOver(turns, freed) {
  let saving = 0;
  turns.forEach((t, i) => {
    saving += freed * (i === 0 ? WEIGHTS.read : prefixWeight(t));
  });
  return saving;
}

/** @param {number} tokens @param {number} window */
function pctOf(tokens, window) {
  return Math.round((tokens * 1000) / windowSize(tokens, undefined, window)) / 10;
}

/**
 * Cost and saving of each compact of a session that has at least one request after it.
 * Cost: the summary request (reads the whole context, writes the summary; not in the
 * transcript, so estimated) plus what the first request after it paid for its context, as
 * measured (part of it, the system prompt and tools, is still read from the cache), over
 * reading it all from the cache.
 * Saving: the freed tokens (before − after) not read again on every later request, until the
 * next compact or the end of the session.
 * @param {Session} session
 * @param {number} window
 * @returns {CompactMeasure[]}
 */
export function measureCompacts(session, window = DEFAULT_CONFIG.window) {
  /** @type {CompactMeasure[]} */
  const out = [];
  session.compacts.forEach((c, k) => {
    const end = session.compacts[k + 1]?.turnIndex ?? session.turns.length;
    const after = session.turns.slice(c.turnIndex, end);
    const first = after[0];
    if (first === undefined || c.preTokens <= 0) return;
    const freed = Math.max(0, c.preTokens - first.ctx);
    const summaryTokens = c.summaryChars / CHARS_PER_TOKEN;
    const firstCost = inputCost(first);
    const cost = c.preTokens * WEIGHTS.read + summaryTokens * WEIGHTS.output + firstCost - first.ctx * WEIGHTS.read;
    const saving = savingOver(after, freed);
    const last = after[after.length - 1] ?? first;
    out.push({
      uuid: c.uuid,
      session: session.id,
      at: c.at,
      trigger: c.trigger,
      preTokens: c.preTokens,
      pct: pctOf(c.preTokens, window),
      after: first.ctx,
      summary: Math.round(summaryTokens),
      growth: after.length > 1 ? Math.round((last.ctx - first.ctx) / (after.length - 1)) : NaN,
      firstCost: Math.round(firstCost),
      freed,
      cost: Math.round(cost),
      saving: Math.round(saving),
      net: Math.round(saving - cost),
      turns: after.length,
      breakEven: freed > 0 ? Math.round((cost / (freed * WEIGHTS.read)) * 10) / 10 : Infinity,
    });
  });
  return out;
}

/**
 * Cost and saving of each handoff + clear: a session writes a handoff file, a later session
 * reads it in its first turns. Cost: the requests that wrote the file, plus the resumed
 * session's reorientation (its first requests that only read). Saving: the context the old
 * session would have carried (its last request) minus the resumed one after reorientation,
 * on every later request of the resumed session.
 * @param {readonly Session[]} sessions
 * @param {number} window
 * @returns {HandoffMeasure[]}
 */
export function measureHandoffs(sessions, window = DEFAULT_CONFIG.window) {
  /** @type {HandoffMeasure[]} */
  const out = [];
  const used = new Set();
  const readers = sessions
    .map((s) => ({ s, read: s.handoffReads.find((r) => r.turnIndex < RESUME_READ_MAX_TURN) }))
    .filter((x) => x.read !== undefined && x.s.turns.length > 0)
    .sort((a, b) => (a.s.turns[0]?.at ?? 0) - (b.s.turns[0]?.at ?? 0));
  for (const { s: next, read } of readers) {
    if (read === undefined) continue;
    const start = next.turns[0]?.at ?? 0;
    /** @type {{ s: Session, w: FileEvent } | null} */
    let best = null;
    for (const s of sessions) {
      if (s === next) continue;
      for (const w of s.handoffWrites) {
        if (w.path !== read.path || w.at > start || used.has(`${s.id}:${w.path}`)) continue;
        if (best === null || w.at > best.w.at) best = { s, w };
      }
    }
    if (best === null) continue;
    used.add(`${best.s.id}:${best.w.path}`);
    const old = best.s;
    const last = old.turns[old.turns.length - 1];
    if (last === undefined) continue;
    const writeTurns = new Set(old.handoffWrites.filter((w) => w.path === read.path).map((w) => w.turnIndex));
    let writeCost = 0;
    for (const i of writeTurns) {
      const t = old.turns[i];
      if (t !== undefined) writeCost += turnCost(t);
    }
    let r = 0;
    let reorientCost = 0;
    while (r < next.turns.length - 1) {
      const t = next.turns[r];
      if (t === undefined || t.tools.length === 0 || !t.tools.every((name) => READ_TOOLS.has(name))) break;
      reorientCost += turnCost(t);
      r++;
    }
    const work = next.turns.slice(r);
    const after = work[0]?.ctx ?? last.ctx;
    const freed = Math.max(0, last.ctx - after);
    const cost = writeCost + reorientCost;
    const saving = savingOver(work, freed);
    out.push({
      from: old.id,
      to: next.id,
      path: read.path,
      at: best.w.at,
      endTokens: last.ctx,
      pct: pctOf(last.ctx, window),
      after,
      freed,
      writeCost: Math.round(writeCost),
      reorientCost: Math.round(reorientCost),
      reorientTurns: r,
      cost: Math.round(cost),
      saving: Math.round(saving),
      net: Math.round(saving - cost),
      turns: work.length,
      breakEven: freed > 0 ? Math.round((cost / (freed * WEIGHTS.read)) * 10) / 10 : Infinity,
    });
  }
  return out;
}

/** @param {readonly number[]} values */
export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return NaN;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? /** @type {number} */ (v[mid]) : (/** @type {number} */ (v[mid - 1]) + /** @type {number} */ (v[mid])) / 2;
}

/**
 * @param {readonly { cost: number, saving: number, net: number }[]} items
 */
function totals(items) {
  let cost = 0;
  let saving = 0;
  for (const x of items) {
    cost += x.cost;
    saving += x.saving;
  }
  return { n: items.length, cost, saving, net: saving - cost };
}

/** @param {unknown} raw @returns {LoopRules} */
export function resolveLoop(raw) {
  const r = isRecord(raw) ? raw : {};
  /** @param {keyof LoopRules} key @param {number} min @param {number} max */
  const pick = (key, min, max) => {
    const v = r[key];
    return typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : DEFAULT_LOOP[key];
  };
  return {
    days: pick("days", 1, 90),
    minCompacts: pick("minCompacts", 1, 100),
    lookbackDays: pick("lookbackDays", 1, 365),
    step: pick("step", 1, 20),
    handoffOnlyMinDays: pick("handoffOnlyMinDays", 1, 90),
    handoffOnlyNoDataDays: pick("handoffOnlyNoDataDays", 1, 180),
    alertCostFactor: pick("alertCostFactor", 1, 100),
    alertRepeatDays: pick("alertRepeatDays", 1, 90),
  };
}

/**
 * The same compact read from several transcripts (a fork or a resume copies its parent's
 * lines) counts once: the copy that saw the most requests after it is kept.
 * @param {readonly CompactMeasure[]} all
 * @returns {CompactMeasure[]}
 */
export function dedupeCompacts(all) {
  /** @type {Map<string, CompactMeasure>} */
  const byUuid = new Map();
  for (const c of all) {
    const kept = byUuid.get(c.uuid);
    if (kept === undefined || c.turns > kept.turns) byUuid.set(c.uuid, c);
  }
  return [...byUuid.values()];
}

/**
 * The compacts the decision rests on: those of the last `days`, or the latest `minCompacts`
 * when there are fewer.
 * @param {readonly CompactMeasure[]} all
 * @param {LoopRules} loop
 * @param {number} now
 */
export function compactSample(all, loop, now) {
  const recent = all.filter((c) => c.at >= now - loop.days * 86_400_000);
  if (recent.length >= loop.minCompacts) return recent;
  return [...all].sort((a, b) => b.at - a.at).slice(0, loop.minCompacts);
}

/**
 * @typedef {{ after: number, summary: number, growth: number, first: number, tokens: number, pct: number,
 *   perTurn: (tokens: number) => number }} Optimum
 */

/**
 * The compact threshold that costs least per request in steady state. A session grows by
 * `growth` tokens per request from `after` (the context right after a compact) up to the
 * threshold P, then compacts. A compact costs read·P (summary request) + output·summary +
 * first − read·after (first: what the first request after it paid for its context), that is
 * read·x + F with x = P − after and F = output·summary + first. Per request, over one cycle
 * of x / growth requests:
 *   f(x) = read·(after + x/2) + read·growth + growth·F / x
 * The minimum is at x = √(2·growth·F / read).
 * Medians of the measured compacts give after, summary, growth and first.
 * @param {readonly CompactMeasure[]} sample
 * @param {number} window
 * @returns {Optimum | null}
 */
export function optimalCompact(sample, window) {
  const after = median(sample.map((c) => c.after));
  const summary = median(sample.map((c) => c.summary));
  const growth = median(sample.map((c) => c.growth));
  const first = median(sample.map((c) => c.firstCost));
  if (!(growth > 0) || !(after > 0) || !Number.isFinite(summary) || !(first > 0)) return null;
  const fixed = WEIGHTS.output * summary + first;
  const x = Math.sqrt((2 * growth * fixed) / WEIGHTS.read);
  /** @param {number} tokens */
  const perTurn = (tokens) => {
    const span = tokens - after;
    if (span <= 0) return Infinity;
    return Math.round(WEIGHTS.read * (after + span / 2) + WEIGHTS.read * growth + (growth * fixed) / span);
  };
  const tokens = after + x;
  return { after, summary, growth, first, tokens: Math.round(tokens), pct: Math.round((tokens * 1000) / window) / 10, perTurn };
}

/**
 * @typedef {{ compacts: CompactMeasure[], handoffs: HandoffMeasure[],
 *   sessions: { id: string, end: number, maxTokens: number }[] }} Measures
 * @typedef {{ patch: Record<string, unknown> | null, history: HistoryEntry | null, decision: string | null,
 *   alerts: Alert[], recommendation: string, figures: Record<string, number> }} LoopResult
 */

/** @param {number} n */
function k(n) {
  if (!Number.isFinite(n)) return "?";
  return Math.abs(n) < 10_000 ? `${(n / 1000).toFixed(1)}k` : `${String(Math.round(n / 1000))}k`;
}

/**
 * The self-correcting rule (ADR-0069, "Cost loop"). Pure: it returns the change to make,
 * never makes it. Every value it proposes stays inside the bounds.
 * - Fewer than `minCompacts` measured compacts: no change.
 * - The compacts of the sample cost more than they saved: mode handoff-only (and an alert).
 * - Otherwise the compact threshold moves by `step` towards the steady-state optimum
 *   (optimalCompact) when the optimum is more than half a step away; a move a bound refuses
 *   is an alert.
 * - In handoff-only mode for `handoffOnlyMinDays` or more, while handoffs cost more than they
 *   saved: compacts again.
 * @param {Measures} m
 * @param {import("./context-guard.mjs").GuardConfig} config the configuration in force
 * @param {import("./context-guard.mjs").Bounds} bounds
 * @param {LoopRules} loop
 * @param {readonly HistoryEntry[]} history
 * @param {number} now
 * @param {number} since alerts about sessions and compacts only for those after this time
 * @returns {LoopResult}
 */
export function decideLoop(m, config, bounds, loop, history, now, since = 0) {
  /** @type {Alert[]} */
  const alerts = [];
  const from = now - loop.days * 86_400_000;
  const sample = compactSample(m.compacts, loop, now);
  const ct = totals(sample);
  const handoffs = m.handoffs.filter((h) => h.at >= from);
  const ht = totals(handoffs);
  const opt = optimalCompact(sample, config.window);
  const currentTokens = (config.compact * config.window) / 100;
  /** @type {Record<string, number>} */
  const figures = {
    compacts: ct.n,
    compactCost: ct.cost,
    compactSaving: ct.saving,
    compactNet: ct.net,
    medianCompactPct: median(sample.map((c) => c.pct)),
    medianBreakEvenTurns: median(sample.map((c) => c.breakEven)),
    medianTurnsAfter: median(sample.map((c) => c.turns)),
    medianAfter: opt?.after ?? NaN,
    medianSummary: opt?.summary ?? NaN,
    medianFirstCost: opt?.first ?? NaN,
    medianGrowthPerTurn: opt?.growth ?? NaN,
    optimumPct: opt?.pct ?? NaN,
    perTurnAtCurrent: opt?.perTurn(currentTokens) ?? NaN,
    perTurnAtOptimum: opt?.perTurn(opt.tokens) ?? NaN,
    handoffs: ht.n,
    handoffCost: ht.cost,
    handoffSaving: ht.saving,
    handoffNet: ht.net,
  };
  const summary = `n=${String(ct.n)} compacts, cost ${k(ct.cost)}, saving ${k(ct.saving)}, net ${ct.net >= 0 ? "+" : ""}${k(ct.net)}`;

  const recent = m.sessions.filter((s) => s.end >= from);
  if (recent.length === 0) alerts.push({ key: "no-data", text: `no transcript with usage in the last ${String(loop.days)} days: nothing measured, nothing changed` });
  const over = recent
    .filter((s) => s.end > since)
    .map((s) => ({ id: s.id, pct: pctOf(s.maxTokens, config.window) }))
    .filter((s) => s.pct > bounds.stopMax)
    .sort((a, b) => b.pct - a.pct);
  for (const s of over) {
    alerts.push({ key: `over-stop:${s.id}`, group: `sessions went above the ${String(bounds.stopMax)} % stop`, text: `${s.id.slice(0, 8)} ${String(s.pct)} %` });
  }
  const mean = ct.n > 0 ? ct.cost / ct.n : 0;
  for (const c of sample.filter((x) => x.at > since && mean > 0 && x.cost > loop.alertCostFactor * mean)) {
    alerts.push({ key: `costly-compact:${c.uuid}`, group: `compacts cost over ${String(loop.alertCostFactor)}x the mean ${k(mean)}`, text: `${c.session.slice(0, 8)} at ${String(c.pct)} % cost ${k(c.cost)}` });
  }

  /** @type {Record<string, unknown> | null} */
  let patch = null;
  let reason = "";
  let recommendation;
  /** @param {number} target */
  const moveTo = (target) => ({ compact: target, compactLate: Math.min(config.handoff, target + (config.compactLate - config.compact)) });

  if (config.mode === "compact") {
    if (ct.n < loop.minCompacts) {
      recommendation = `keep: ${String(ct.n)} measured compacts, fewer than the ${String(loop.minCompacts)} needed to decide`;
    } else if (ct.net < 0) {
      patch = { mode: "handoff-only" };
      reason = `compacts cost more than they save (${summary})`;
      recommendation = "handoff-only";
      alerts.push({ key: "compacts-unprofitable", text: `compacts cost more than they save: ${summary}; mode set to handoff-only` });
    } else if (opt === null) {
      recommendation = `keep compacts at ${String(config.compact)} % (no growth measured to place the optimum)`;
    } else {
      const optText = `optimum ${String(opt.pct)} % (after ${k(opt.after)}, first request ${k(opt.first)}, summary ${k(opt.summary)}, growth ${k(opt.growth)}/turn; per turn ${k(figures["perTurnAtCurrent"] ?? NaN)} at ${String(config.compact)} % vs ${k(figures["perTurnAtOptimum"] ?? NaN)} at optimum; ${summary})`;
      const lo = bounds.compact[0];
      const hi = Math.min(bounds.compact[1], config.handoff);
      const direction = opt.pct < config.compact - loop.step / 2 ? -1 : opt.pct > config.compact + loop.step / 2 ? 1 : 0;
      const target = Math.min(hi, Math.max(lo, config.compact + direction * loop.step));
      if (direction === 0) {
        recommendation = `keep compacts at ${String(config.compact)} %: ${optText}`;
      } else if (target === config.compact) {
        recommendation = `keep compacts at ${String(config.compact)} % (bound): ${optText}`;
        alerts.push({ key: `bound:compact-${direction < 0 ? "min" : "max"}`, text: `compact threshold wants to move ${direction < 0 ? "below" : "above"} ${String(config.compact)} % but that is its bound: ${optText}` });
      } else {
        patch = moveTo(target);
        reason = optText;
        recommendation = `move compact to ${String(target)} %: ${optText}`;
      }
    }
  } else {
    const entered = [...history].reverse().find((h) => h.to["mode"] === "handoff-only");
    const enteredAt = entered === undefined ? 0 : time(entered.at);
    const days = entered === undefined ? 0 : (now - enteredAt) / 86_400_000;
    const measuredSince = m.handoffs.filter((h) => h.at >= enteredAt).length;
    if (entered !== undefined && days >= loop.handoffOnlyMinDays && ht.n > 0 && ht.net < 0) {
      patch = { mode: "compact" };
      reason = `handoff-only for ${String(Math.floor(days))} days and handoffs cost more than they save (n=${String(ht.n)}, cost ${k(ht.cost)}, saving ${k(ht.saving)})`;
      recommendation = "re-enable compacts";
    } else if (entered !== undefined && days >= loop.handoffOnlyNoDataDays && measuredSince === 0) {
      patch = { mode: "compact" };
      reason = `handoff-only for ${String(Math.floor(days))} days and no handoff measured since: back to compacts to measure again`;
      recommendation = "re-enable compacts (no handoff data)";
      alerts.push({ key: "handoff-only-no-data", text: `no handoff measured in ${String(Math.floor(days))} days of handoff-only: mode set back to compact` });
    } else {
      recommendation = entered === undefined ? "keep handoff-only (set by hand: the loop does not undo it)" : "keep handoff-only";
    }
  }

  /** @type {HistoryEntry | null} */
  let entry = null;
  if (patch !== null) {
    /** @type {Record<string, unknown>} */
    const before = {};
    const current = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (config));
    for (const key of Object.keys(patch)) before[key] = current[key];
    entry = { at: new Date(now).toISOString(), from: before, to: patch, reason, figures };
  }
  const decision = entry === null ? null : `${Object.keys(entry.to).map((key) => `${key} ${String(entry.from[key])}→${String(entry.to[key])}`).join(", ")}: ${reason}`;
  return { patch, history: entry, decision, alerts, recommendation, figures };
}

/**
 * Alerts not already sent in the last `repeatDays`.
 * @param {readonly Alert[]} alerts
 * @param {LoopState} state
 * @param {number} now
 * @param {number} repeatDays
 */
export function freshAlerts(alerts, state, now, repeatDays) {
  return alerts.filter((a) => {
    const last = state.alerts[a.key];
    return last === undefined || now - time(last) >= repeatDays * 86_400_000;
  });
}

/**
 * The state after a run: the alerts sent now recorded, those older than `repeatDays`
 * dropped (they may be sent again anyway), so the file does not grow forever.
 * @param {LoopState} state
 * @param {readonly Alert[]} sent
 * @param {number} now
 * @param {number} repeatDays
 * @returns {LoopState}
 */
export function nextState(state, sent, now, repeatDays) {
  /** @type {Record<string, string>} */
  const alerts = {};
  for (const [key, at] of Object.entries(state.alerts)) if (now - time(at) < repeatDays * 86_400_000) alerts[key] = at;
  const stamp = new Date(now).toISOString();
  for (const a of sent) alerts[a.key] = stamp;
  return { lastRunAt: stamp, alerts };
}

/**
 * One coordination-log text per alert, alerts of a group joined in one line (the first 5
 * items named).
 * @param {readonly Alert[]} alerts
 * @returns {string[]}
 */
export function renderAlerts(alerts) {
  /** @type {string[]} */
  const out = [];
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const a of alerts) {
    if (a.group === undefined) {
      out.push(a.text);
      continue;
    }
    const items = groups.get(a.group) ?? [];
    if (items.length === 0) groups.set(a.group, items);
    items.push(a.text);
  }
  for (const [group, items] of groups) out.push(`${String(items.length)} ${group}: ${items.slice(0, 5).join(", ")}${items.length > 5 ? ", ..." : ""}`);
  return out;
}

/** @param {number} now */
export function coordStamp(now) {
  return `${new Date(now).toISOString().slice(0, 16)}Z`;
}

/**
 * The transcript folders of this repository: the main checkout's and its worktrees'.
 * @param {string} projectsDir
 * @param {string} main
 */
export function projectFolders(projectsDir, main) {
  const prefix = main.replace(/[^A-Za-z0-9]/g, "-");
  let names;
  try {
    names = readdirSync(projectsDir);
  } catch {
    return [];
  }
  return names.filter((n) => n === prefix || n.startsWith(`${prefix}--claude-worktrees-`)).map((n) => join(projectsDir, n));
}

/**
 * @param {string[]} folders
 * @param {number} notBefore
 * @returns {Session[]}
 */
function readSessions(folders, notBefore) {
  /** @type {{ session: Session, born: number }[]} */
  const items = [];
  for (const folder of folders) {
    for (const name of readdirSync(folder)) {
      if (!name.endsWith(".jsonl")) continue;
      const path = join(folder, name);
      try {
        const stat = statSync(path);
        if (stat.mtimeMs < notBefore) continue;
        items.push({ session: parseSession(name.slice(0, -".jsonl".length), readFileSync(path, "utf8")), born: stat.birthtimeMs || stat.ctimeMs });
      } catch (error) {
        // A transcript gone since the listing is skipped; any other error stops the run.
        if (!isRecord(error) || error["code"] !== "ENOENT") throw error;
      }
    }
  }
  return markCopies(items);
}

/** @param {string} path @returns {unknown} */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** @param {string} path @returns {HistoryEntry[]} */
function readHistory(path) {
  if (!existsSync(path)) return [];
  /** @type {HistoryEntry[]} */
  const out = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    try {
      const v = /** @type {unknown} */ (JSON.parse(line));
      if (isRecord(v) && typeof v["at"] === "string" && isRecord(v["to"])) out.push(/** @type {HistoryEntry} */ (/** @type {unknown} */ (v)));
    } catch {
      // blank or broken line
    }
  }
  return out;
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ days?: number, json: boolean, apply: boolean, coord?: string, projects?: string, now?: number }} */
  const args = { json: false, apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === "--json") args.json = true;
    else if (a === "--apply") args.apply = true;
    else if (v !== undefined && (a === "--days" || a === "--coord" || a === "--projects" || a === "--now")) {
      if (a === "--days") args.days = Number(v);
      else if (a === "--coord") args.coord = v;
      else if (a === "--projects") args.projects = v;
      else args.now = time(v);
      i++;
    } else throw new Error(`unknown argument: ${String(a)}`);
  }
  return args;
}

/** @param {number} n */
function fmt(n) {
  return Number.isFinite(n) ? n.toLocaleString("en-US") : "∞";
}

/**
 * @param {Measures} m
 * @param {LoopResult} result
 * @param {import("./context-guard.mjs").GuardConfig} config
 */
function textReport(m, result, config) {
  const lines = [`Context cost (input-token equivalents; config: mode ${config.mode}, compact ${config.compact} %, handoff ${config.handoff} %, stop ${config.stop} %)`, ""];
  lines.push("Compacts: date, session, trigger, at %, before→after, cost, saving, net, turns after / break-even");
  for (const c of [...m.compacts].sort((a, b) => a.at - b.at)) {
    lines.push(`  ${new Date(c.at).toISOString().slice(0, 16)} ${c.session.slice(0, 8)} ${c.trigger.padEnd(6)} ${String(c.pct).padStart(5)} % ${k(c.preTokens)}→${k(c.after)} cost ${fmt(c.cost)} saving ${fmt(c.saving)} net ${fmt(c.net)} turns ${c.turns}/${fmt(c.breakEven)}`);
  }
  lines.push("", "Handoffs + clear: date, from→to, at %, before→after, write + reorientation cost, saving, net, turns after");
  for (const h of [...m.handoffs].sort((a, b) => a.at - b.at)) {
    lines.push(`  ${new Date(h.at).toISOString().slice(0, 16)} ${h.from.slice(0, 8)}→${h.to.slice(0, 8)} ${String(h.pct).padStart(5)} % ${k(h.endTokens)}→${k(h.after)} cost ${fmt(h.writeCost)}+${fmt(h.reorientCost)} saving ${fmt(h.saving)} net ${fmt(h.net)} turns ${h.turns}`);
  }
  const f = result.figures;
  lines.push(
    "",
    `Sample: ${fmt(f["compacts"] ?? 0)} compacts, cost ${fmt(f["compactCost"] ?? 0)}, saving ${fmt(f["compactSaving"] ?? 0)}, net ${fmt(f["compactNet"] ?? 0)}; median at ${fmt(f["medianCompactPct"] ?? NaN)} %, break-even ${fmt(f["medianBreakEvenTurns"] ?? NaN)} turns, ${fmt(f["medianTurnsAfter"] ?? NaN)} turns after`,
    `        context after compact ${fmt(f["medianAfter"] ?? NaN)}, its first request ${fmt(f["medianFirstCost"] ?? NaN)}, summary ${fmt(f["medianSummary"] ?? NaN)}, growth ${fmt(f["medianGrowthPerTurn"] ?? NaN)}/turn: optimum ${fmt(f["optimumPct"] ?? NaN)} %, per turn ${fmt(f["perTurnAtCurrent"] ?? NaN)} at ${String(config.compact)} % vs ${fmt(f["perTurnAtOptimum"] ?? NaN)} at optimum`,
    `        ${fmt(f["handoffs"] ?? 0)} handoffs, cost ${fmt(f["handoffCost"] ?? 0)}, saving ${fmt(f["handoffSaving"] ?? 0)}, net ${fmt(f["handoffNet"] ?? 0)}`,
    `Recommendation: ${result.recommendation}`,
  );
  if (result.decision !== null) lines.push(`Decision: ${result.decision}`);
  for (const text of renderAlerts(result.alerts)) lines.push(`Alert: ${text}`);
  return lines.join("\n");
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {(line: string) => void} print
 */
export function run(argv, env, print) {
  const args = parseArgs(argv);
  const now = args.now ?? Date.now();
  const projectDir = env["CLAUDE_PROJECT_DIR"] ?? process.cwd();
  const main = mainCheckout(projectDir);
  const repo = readJson(join(projectDir, ".claude", "context-guard.json"));
  const repoRecord = isRecord(repo) ? repo : {};
  const bounds = resolveBounds(repoRecord["bounds"]);
  const loop = resolveLoop(repoRecord["loop"]);
  if (args.days !== undefined && Number.isFinite(args.days) && args.days > 0) loop.days = args.days;
  const configPath = localConfigPath(projectDir, env);
  const override = readJson(configPath);
  const config = resolveConfig(repoRecord["config"], override, bounds);
  const contextDir = dirname(configPath);
  const historyPath = join(contextDir, "context-guard-history.jsonl");
  const statePath = join(contextDir, "context-cost-state.json");
  const rawState = readJson(statePath);
  /** @type {LoopState} */
  const state = isRecord(rawState) && isRecord(rawState["alerts"])
    ? { lastRunAt: typeof rawState["lastRunAt"] === "string" ? rawState["lastRunAt"] : undefined, alerts: /** @type {Record<string, string>} */ (rawState["alerts"]) }
    : { alerts: {} };

  const projectsDir = args.projects ?? join(homedir(), ".claude", "projects");
  const sessions = readSessions(projectFolders(projectsDir, main), now - Math.max(loop.lookbackDays, loop.days) * 86_400_000);
  /** @type {Measures} */
  const m = {
    compacts: dedupeCompacts(sessions.flatMap((s) => measureCompacts(s, config.window))),
    handoffs: measureHandoffs(sessions, config.window),
    sessions: sessions.flatMap((s) => {
      const own = s.turns.filter((t) => !t.copied);
      const last = own[own.length - 1];
      return last === undefined ? [] : [{ id: s.id, end: last.at, maxTokens: Math.max(...own.map((t) => t.ctx)) }];
    }),
  };
  const history = readHistory(historyPath);
  const since = args.apply ? time(state.lastRunAt) : 0;
  const result = decideLoop(m, config, bounds, loop, history, now, since);

  if (args.apply) {
    mkdirSync(contextDir, { recursive: true });
    const coordPath = args.coord ?? join(dirname(main), "factory-coord.md");
    const stamp = coordStamp(now);
    /** @type {string[]} */
    const coord = [];
    if (result.patch !== null && result.history !== null) {
      const next = { ...(isRecord(override) ? override : {}), ...result.patch };
      const checked = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (resolveConfig(repoRecord["config"], next, bounds)));
      // Only tunable keys, with their checked values: whatever else the file held is dropped.
      /** @type {Record<string, unknown>} */
      const written = {};
      for (const key of TUNABLE) if (key in next) written[key] = checked[key];
      writeFileSync(configPath, `${JSON.stringify(written, null, 2)}\n`);
      appendFileSync(historyPath, `${JSON.stringify(result.history)}\n`);
      coord.push(`${stamp} [context-cost] DECISION ${result.decision ?? ""}`);
    }
    const fresh = freshAlerts(result.alerts, state, now, loop.alertRepeatDays);
    for (const text of renderAlerts(fresh)) coord.push(`${stamp} [context-cost] ALERT ${text}`);
    if (coord.length > 0) appendFileSync(coordPath, `${coord.join("\n")}\n`);
    writeFileSync(statePath, `${JSON.stringify(nextState(state, fresh, now, loop.alertRepeatDays), null, 2)}\n`);
  }

  print(args.json ? JSON.stringify({ config, measures: m, result }, null, 2) : textReport(m, result, config));
  return result;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    run(process.argv.slice(2), process.env, (line) => {
      process.stdout.write(`${line}\n`);
    });
  } catch (error) {
    process.stderr.write(`context-cost: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
