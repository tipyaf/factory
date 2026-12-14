// @ts-check
/**
 * Context guard (ADR-0069): a Claude Code hook that applies the factory's context rule
 * to every session on this repository.
 *
 * Run on SessionStart, UserPromptSubmit and PostToolUse (see .claude/settings.json).
 * It estimates how full the session's context window is from the transcript, and when
 * the session enters a new band it injects one short instruction (additionalContext).
 * It never blocks: any error, missing input or unknown shape ends silently with exit 0.
 *
 * Plain JavaScript with no dependency, so it runs on whatever `node` the hook shell finds
 * (the hook shell may not use the repository's Node version).
 */
import { closeSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** Compacts allowed per session before a handoff is due instead. */
export const MAX_COMPACTS = 3;
/** Context window used when nothing else is known (Opus 5.5 in Claude Code, measured 2026-12-14). */
export const DEFAULT_WINDOW = 400_000;
/** Next window size assumed when the measured tokens exceed the configured one. */
export const LARGE_WINDOW = 1_000_000;
/** In the stop band, the instruction is repeated each time the context grows by this many points. */
export const STOP_REPEAT_STEP = 5;
/** Bytes read from the end of the transcript to find the latest usage. */
const TAIL_BYTES = 512 * 1024;
/** State files older than this are removed at session start. */
const STATE_TTL_MS = 7 * 24 * 3600 * 1000;

/** @typedef {"ok" | "compact" | "compact-late" | "handoff" | "stop"} Band */
/** @typedef {{ lastBand: Band, lastPct: number, compacts: number }} GuardState */

/** @type {readonly Band[]} */
const BAND_ORDER = ["ok", "compact", "compact-late", "handoff", "stop"];

/** @returns {GuardState} */
export function initialState() {
  return { lastBand: "ok", lastPct: 0, compacts: 0 };
}

/**
 * The band of a context percentage, before the compact count is taken into account.
 * @param {number} pct
 * @returns {Band}
 */
export function bandFor(pct) {
  if (pct >= 65) return "stop";
  if (pct >= 55) return "handoff";
  if (pct >= 45) return "compact-late";
  if (pct >= 35) return "compact";
  return "ok";
}

/**
 * The band that applies: once the compacts are used up, a compact band means a handoff.
 * @param {number} pct
 * @param {number} compacts
 * @returns {Band}
 */
export function effectiveBand(pct, compacts) {
  const band = bandFor(pct);
  if ((band === "compact" || band === "compact-late") && compacts >= MAX_COMPACTS) return "handoff";
  return band;
}

/** @param {Band} band */
function rank(band) {
  return BAND_ORDER.indexOf(band);
}

const SAFE_POINT =
  "Safe point: no live background task or monitor, nothing uncommitted that is not in the handoff, no long command in flight (fx run, gate, CI): wait for it, never kill it.";

/**
 * The instruction injected when a session enters a band.
 * @param {Band} band
 * @param {number} pct
 * @param {number} compacts
 * @param {string} handoffDir
 * @returns {string | null}
 */
export function messageFor(band, pct, compacts, handoffDir) {
  const head = `[context-guard] Context at ${String(pct)} %`;
  const handoff = `write a handoff file in ${handoffDir}/<task-name>.md (checklist: docs/bootstrap/context-handoff.md)`;
  switch (band) {
    case "ok":
      return null;
    case "compact":
      return `${head} (compact band 35-45 %, compacts used ${String(compacts)}/${String(MAX_COMPACTS)}). Finish the current step; at the next safe point say that a /compact is due (only the user can run it; a session started by another one tells that session). ${SAFE_POINT}`;
    case "compact-late":
      return `${head}, past the compact band (compacts used ${String(compacts)}/${String(MAX_COMPACTS)}). A /compact is overdue: ask for it at the very next safe point, before any new step. ${SAFE_POINT}`;
    case "handoff": {
      const why = compacts >= MAX_COMPACTS && pct < 55 ? `all ${String(MAX_COMPACTS)} compacts used` : "55 % or more";
      return `${head} (${why}). No more compact: at the next safe point ${handoff}, then ask for a clear and a restart from that handoff. Start no new large step. ${SAFE_POINT}`;
    }
    case "stop":
      return `${head} (65 % or more). Start no new work. Right after the current tool call (wait for running commands, never kill them), ${handoff} and ask for a clear and a restart from it.`;
  }
}

/**
 * Decides what to inject for a new measurement. Pure: returns the next state.
 * A band is announced once, when the session enters it; a drop (after a compact or a
 * clear) re-arms the lower bands. In the stop band the instruction repeats every
 * STOP_REPEAT_STEP points.
 * @param {GuardState} state
 * @param {number} pct
 * @param {string} handoffDir
 * @returns {{ state: GuardState, message: string | null }}
 */
export function decide(state, pct, handoffDir) {
  const band = effectiveBand(pct, state.compacts);
  const entered = rank(band) > rank(state.lastBand);
  const repeatStop = band === "stop" && state.lastBand === "stop" && pct >= state.lastPct + STOP_REPEAT_STEP;
  if (entered || repeatStop) {
    return {
      state: { ...state, lastBand: band, lastPct: pct },
      message: messageFor(band, pct, state.compacts, handoffDir),
    };
  }
  if (rank(band) < rank(state.lastBand)) {
    return { state: { ...state, lastBand: band, lastPct: pct }, message: null };
  }
  return { state, message: null };
}

/**
 * Handles SessionStart. A compact counts one and re-arms the bands; a clear or a new
 * session starts from zero.
 * @param {GuardState} state
 * @param {string} source
 * @returns {{ state: GuardState, message: string | null }}
 */
export function onSessionStart(state, source) {
  if (source === "compact") {
    const compacts = state.compacts + 1;
    const left = MAX_COMPACTS - compacts;
    const message =
      left > 0
        ? `[context-guard] Compact ${String(compacts)}/${String(MAX_COMPACTS)} recorded for this session.`
        : `[context-guard] Compact ${String(compacts)}/${String(MAX_COMPACTS)} recorded: no compact left. At the next threshold (35 % or more) write a handoff and ask for a clear instead.`;
    return { state: { lastBand: "ok", lastPct: 0, compacts }, message };
  }
  if (source === "clear" || source === "startup") return { state: initialState(), message: null };
  return { state, message: null };
}

/**
 * The context size of the latest main-chain assistant turn in a transcript excerpt:
 * input + cache creation + cache read tokens, as the status line counts them.
 * @param {string} jsonl
 * @returns {{ tokens: number, model: string } | null}
 */
export function latestUsage(jsonl) {
  const lines = jsonl.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line === undefined || !line.includes('"assistant"') || !line.includes('"usage"')) continue;
    /** @type {unknown} */
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(entry) || entry["type"] !== "assistant" || entry["isSidechain"] === true) continue;
    const message = entry["message"];
    if (!isRecord(message)) continue;
    const usage = message["usage"];
    if (!isRecord(usage)) continue;
    const tokens = num(usage["input_tokens"]) + num(usage["cache_creation_input_tokens"]) + num(usage["cache_read_input_tokens"]);
    if (tokens <= 0) continue;
    const model = typeof message["model"] === "string" ? message["model"] : "";
    return { tokens, model };
  }
  return null;
}

/**
 * The window size: FACTORY_CONTEXT_WINDOW when set, otherwise the default; a window the
 * measurement already exceeds cannot be the right one, so the large window is assumed.
 * @param {number} tokens
 * @param {string | undefined} override
 * @returns {number}
 */
export function windowSize(tokens, override) {
  const configured = override !== undefined && /^\d+$/.test(override) ? Number(override) : DEFAULT_WINDOW;
  const base = configured > 0 ? configured : DEFAULT_WINDOW;
  return tokens > base ? Math.max(LARGE_WINDOW, tokens) : base;
}

/**
 * @param {number} tokens
 * @param {number} window
 */
export function percent(tokens, window) {
  return Math.floor((tokens * 100) / window);
}

/**
 * Where handoff files go: FACTORY_HANDOFF_DIR, or `factory-handoffs` next to the main
 * checkout (a worktree under `<main>/.claude/worktrees/` resolves to the main checkout).
 * @param {string} projectDir
 * @param {string | undefined} override
 */
export function handoffDirFor(projectDir, override) {
  if (override !== undefined && override !== "") return override;
  const marker = `${sep}.claude${sep}worktrees${sep}`;
  const at = projectDir.indexOf(marker);
  const main = at >= 0 ? projectDir.slice(0, at) : projectDir;
  return join(dirname(main), "factory-handoffs");
}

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

/** @param {string} path */
function readTail(path) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    const text = buffer.toString("utf8");
    return length < size ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

/** @param {string} dir @param {string} sessionId */
function statePath(dir, sessionId) {
  return join(dir, `${sessionId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

/**
 * @param {string} path
 * @returns {GuardState}
 */
function loadState(path) {
  try {
    /** @type {unknown} */
    const raw = JSON.parse(readFileSync(path, "utf8"));
    if (isRecord(raw) && typeof raw["lastBand"] === "string" && BAND_ORDER.includes(/** @type {Band} */ (raw["lastBand"]))) {
      return { lastBand: /** @type {Band} */ (raw["lastBand"]), lastPct: num(raw["lastPct"]), compacts: num(raw["compacts"]) };
    }
  } catch {
    // No state yet, or an unreadable one: start fresh.
  }
  return initialState();
}

/** @param {string} dir */
function pruneOld(dir) {
  const now = Date.now();
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (now - statSync(path).mtimeMs > STATE_TTL_MS) rmSync(path, { force: true });
  }
}

/**
 * @param {string} event
 * @param {string} text
 */
function output(event, text) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
}

/**
 * Runs the hook on its stdin payload. Exported for the integration of the entry point only.
 * @param {string} stdin
 * @param {Record<string, string | undefined>} env
 */
export function run(stdin, env) {
  /** @type {unknown} */
  const input = JSON.parse(stdin);
  if (!isRecord(input)) return;
  // A subagent has its own context; the rule is for the session itself.
  if (typeof input["agent_id"] === "string" && input["agent_id"] !== "") return;
  const sessionId = input["session_id"];
  const event = input["hook_event_name"];
  if (typeof sessionId !== "string" || sessionId === "" || typeof event !== "string") return;

  const dir = env["FACTORY_CONTEXT_GUARD_DIR"] ?? join(tmpdir(), "factory-context-guard");
  mkdirSync(dir, { recursive: true });
  const path = statePath(dir, sessionId);
  const state = loadState(path);

  /** @type {{ state: GuardState, message: string | null }} */
  let result;
  if (event === "SessionStart") {
    pruneOld(dir);
    result = onSessionStart(state, typeof input["source"] === "string" ? input["source"] : "");
  } else if (event === "UserPromptSubmit" || event === "PostToolUse") {
    const transcript = input["transcript_path"];
    if (typeof transcript !== "string" || transcript === "") return;
    const usage = latestUsage(readTail(transcript));
    if (usage === null) return;
    const pct = percent(usage.tokens, windowSize(usage.tokens, env["FACTORY_CONTEXT_WINDOW"]));
    const projectDir = env["CLAUDE_PROJECT_DIR"] ?? (typeof input["cwd"] === "string" ? input["cwd"] : process.cwd());
    result = decide(state, pct, handoffDirFor(projectDir, env["FACTORY_HANDOFF_DIR"]));
  } else {
    return;
  }

  if (JSON.stringify(result.state) !== JSON.stringify(state)) writeFileSync(path, JSON.stringify(result.state));
  if (result.message !== null) output(event, result.message);
}

function main() {
  /** @type {Buffer[]} */
  const chunks = [];
  process.stdin.on("data", (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  });
  process.stdin.on("end", () => {
    try {
      run(Buffer.concat(chunks).toString("utf8"), process.env);
    } catch {
      // Fail-safe: the guard never disturbs a session.
    }
    process.exit(0);
  });
  process.stdin.on("error", () => process.exit(0));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
