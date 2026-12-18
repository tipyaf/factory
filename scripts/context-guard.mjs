// @ts-check
/**
 * Context guard (ADR-0069): a Claude Code hook that applies the factory's context rule
 * to every session on this repository.
 *
 * Run on SessionStart, UserPromptSubmit, PostToolUse and PreToolUse (see .claude/settings.json).
 * It estimates how full the session's context window is from the transcript, and when
 * the session enters a new band it injects one short instruction (additionalContext).
 * It never blocks below the stop; at the stop, PreToolUse refuses every tool call but reading
 * and writing the handoff and the coordination log. Any error, missing input or unknown shape
 * ends silently with exit 0.
 *
 * Plain JavaScript with no dependency, so it runs on whatever `node` the hook shell finds
 * (the hook shell may not use the repository's Node version).
 */
import { appendFileSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, sep } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/** Context window used when nothing else is known (Opus 5.5 in Claude Code, measured 2026-12-14). */
export const DEFAULT_WINDOW = 400_000;
/** Next window size assumed when the measured tokens exceed the configured one. */
export const LARGE_WINDOW = 1_000_000;
/**
 * The real context windows of the models in use (Sonnet/Haiku 200k, Opus 5.5 400k, 1M): a
 * configured or environment window outside this range is forced into it, so no setting can
 * make a full context read as nearly empty.
 */
export const WINDOW_LIMITS = Object.freeze(/** @type {[number, number]} */ ([200_000, LARGE_WINDOW]));
/** The error log of the guard, in its state folder, is cut back past this size. */
const ERROR_LOG_MAX_BYTES = 64 * 1024;
/** Bytes read from the end of the transcript to find the latest usage. */
const TAIL_BYTES = 512 * 1024;
/** State files older than this are removed at session start. */
const STATE_TTL_MS = 7 * 24 * 3600 * 1000;

/** @typedef {"ok" | "compact" | "compact-late" | "handoff" | "stop"} Band */
/** @typedef {{ lastBand: Band, lastPct: number, compacts: number }} GuardState */
/** @typedef {"compact" | "handoff-only"} Mode */
/**
 * @typedef {{ mode: Mode, window: number, compact: number, compactLate: number, handoff: number, stop: number,
 *   maxCompacts: number, stopRepeatStep: number }} GuardConfig
 */
/** @typedef {{ compact: [number, number], handoff: [number, number], stopMax: number, maxCompacts: [number, number] }} Bounds */

/** @type {Readonly<GuardConfig>} */
export const DEFAULT_CONFIG = Object.freeze({
  mode: "compact",
  window: DEFAULT_WINDOW,
  compact: 35,
  compactLate: 45,
  handoff: 55,
  stop: 60,
  maxCompacts: 3,
  stopRepeatStep: 5,
});

/** Bounds no configuration may leave (ADR-0069): the automatic tuning moves only inside them. */
/** @type {Readonly<Bounds>} */
export const DEFAULT_BOUNDS = Object.freeze({
  compact: /** @type {[number, number]} */ ([30, 50]),
  handoff: /** @type {[number, number]} */ ([50, 55]),
  stopMax: 60,
  maxCompacts: /** @type {[number, number]} */ ([0, 3]),
});

/** @type {readonly Band[]} */
const BAND_ORDER = ["ok", "compact", "compact-late", "handoff", "stop"];

/** @returns {GuardState} */
export function initialState() {
  return { lastBand: "ok", lastPct: 0, compacts: 0 };
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 */
function bounded(value, fallback, min, max) {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Bounds from the repository file, which only a reviewed change may widen; the hard stop
 * never goes above 60 %.
 * @param {unknown} raw
 * @returns {Bounds}
 */
export function resolveBounds(raw) {
  const b = isRecord(raw) ? raw : {};
  /** @param {unknown} v @param {[number, number]} d @returns {[number, number]} */
  const pair = (v, d) => {
    if (!Array.isArray(v) || v.length !== 2) return d;
    const lo = bounded(v[0], d[0], 0, 100);
    const hi = bounded(v[1], d[1], 0, 100);
    return lo <= hi ? [lo, hi] : d;
  };
  return {
    compact: pair(b["compact"], DEFAULT_BOUNDS.compact),
    handoff: pair(b["handoff"], DEFAULT_BOUNDS.handoff),
    stopMax: bounded(b["stopMax"], DEFAULT_BOUNDS.stopMax, 0, DEFAULT_BOUNDS.stopMax),
    maxCompacts: pair(b["maxCompacts"], DEFAULT_BOUNDS.maxCompacts),
  };
}

/**
 * Merges the repository defaults and the local override, then forces every value inside
 * the bounds and keeps compact < compactLate < handoff < stop. The window comes from the
 * repository file only, inside WINDOW_LIMITS.
 * @param {unknown} base the `config` of the repository file
 * @param {unknown} override the local, machine-tuned file
 * @param {Bounds} bounds
 * @returns {GuardConfig}
 */
export function resolveConfig(base, override, bounds) {
  const merged = { ...(isRecord(base) ? base : {}), ...(isRecord(override) ? override : {}) };
  const d = DEFAULT_CONFIG;
  const mode = merged["mode"] === "handoff-only" ? "handoff-only" : "compact";
  // The window is a fact about the model, not a tuning: only the reviewed repository file
  // (or FACTORY_CONTEXT_WINDOW, see windowSize) sets it, never the local override.
  const window = bounded(isRecord(base) ? base["window"] : undefined, d.window, WINDOW_LIMITS[0], WINDOW_LIMITS[1]);
  // The stop never goes below the lowest handoff threshold, so it cannot drag handoff out of its bounds.
  const stop = bounded(merged["stop"], d.stop, Math.min(bounds.handoff[0], bounds.stopMax), bounds.stopMax);
  const handoff = Math.min(bounded(merged["handoff"], d.handoff, bounds.handoff[0], bounds.handoff[1]), stop);
  const compact = Math.min(bounded(merged["compact"], d.compact, bounds.compact[0], bounds.compact[1]), handoff);
  const compactLate = bounded(merged["compactLate"], compact + 10, compact, handoff);
  const maxCompacts = bounded(merged["maxCompacts"], d.maxCompacts, bounds.maxCompacts[0], bounds.maxCompacts[1]);
  const stopRepeatStep = bounded(merged["stopRepeatStep"], d.stopRepeatStep, 1, 100);
  return { mode, window, compact, compactLate, handoff, stop, maxCompacts, stopRepeatStep };
}

/**
 * The band of a context percentage, before the compact count is taken into account.
 * @param {number} pct
 * @param {GuardConfig} config
 * @returns {Band}
 */
export function bandFor(pct, config = DEFAULT_CONFIG) {
  if (pct >= config.stop) return "stop";
  if (pct >= config.handoff) return "handoff";
  if (pct >= config.compactLate) return "compact-late";
  if (pct >= config.compact) return "compact";
  return "ok";
}

/**
 * The band that applies: once the compacts are used up, or in handoff-only mode, a
 * compact band means a handoff.
 * @param {number} pct
 * @param {number} compacts
 * @param {GuardConfig} config
 * @returns {Band}
 */
export function effectiveBand(pct, compacts, config = DEFAULT_CONFIG) {
  const band = bandFor(pct, config);
  const noCompact = config.mode === "handoff-only" || compacts >= config.maxCompacts;
  if ((band === "compact" || band === "compact-late") && noCompact) return "handoff";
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
 * @param {GuardConfig} config
 * @returns {string | null}
 */
export function messageFor(band, pct, compacts, handoffDir, config = DEFAULT_CONFIG) {
  const head = `[context-guard] Context at ${String(pct)} %`;
  const used = `compacts used ${String(compacts)}/${String(config.maxCompacts)}`;
  const handoff = `write a handoff file in ${handoffDir}/<task-name>.md (checklist: docs/bootstrap/context-handoff.md)`;
  switch (band) {
    case "ok":
      return null;
    case "compact":
      return `${head} (compact band ${String(config.compact)}-${String(config.compactLate)} %, ${used}). Finish the current step; at the next safe point say that a /compact is due (only the user can run it; a session started by another one tells that session). ${SAFE_POINT}`;
    case "compact-late":
      return `${head}, past the compact band (${used}). A /compact is overdue: ask for it at the very next safe point, before any new step. ${SAFE_POINT}`;
    case "handoff": {
      const why =
        pct >= config.handoff
          ? `${String(config.handoff)} % or more`
          : config.mode === "handoff-only"
            ? "handoff-only mode: no compacts"
            : `all ${String(config.maxCompacts)} compacts used`;
      return `${head} (${why}). No more compact: at the next safe point ${handoff}, then ask for a clear and a restart from that handoff. Start no new large step. ${SAFE_POINT}`;
    }
    case "stop":
      return `${head} (${String(config.stop)} % or more, hard limit). Start no new work. Right after the current tool call (wait for running commands, never kill them), ${handoff} and ask for a clear and a restart from it.`;
  }
}

/**
 * Decides what to inject for a new measurement. Pure: returns the next state.
 * A band is announced once, when the session enters it; a drop (after a compact or a
 * clear) re-arms the lower bands. In the stop band the instruction repeats every
 * `stopRepeatStep` points.
 * @param {GuardState} state
 * @param {number} pct
 * @param {string} handoffDir
 * @param {GuardConfig} config
 * @returns {{ state: GuardState, message: string | null }}
 */
export function decide(state, pct, handoffDir, config = DEFAULT_CONFIG) {
  const band = effectiveBand(pct, state.compacts, config);
  const entered = rank(band) > rank(state.lastBand);
  const repeatStop = band === "stop" && state.lastBand === "stop" && pct >= state.lastPct + config.stopRepeatStep;
  if (entered || repeatStop) {
    return {
      state: { ...state, lastBand: band, lastPct: pct },
      message: messageFor(band, pct, state.compacts, handoffDir, config),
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
 * @param {GuardConfig} config
 * @returns {{ state: GuardState, message: string | null }}
 */
export function onSessionStart(state, source, config = DEFAULT_CONFIG) {
  if (source === "compact") {
    const compacts = state.compacts + 1;
    const max = config.maxCompacts;
    const message =
      compacts < max && config.mode === "compact"
        ? `[context-guard] Compact ${String(compacts)}/${String(max)} recorded for this session.`
        : `[context-guard] Compact ${String(compacts)}/${String(max)} recorded: no compact left. At the next threshold (${String(config.compact)} % or more) write a handoff and ask for a clear instead.`;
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
 * The window size: FACTORY_CONTEXT_WINDOW when set, otherwise the configured one, both forced
 * into WINDOW_LIMITS; a window the measurement already exceeds cannot be the right one, so
 * the large window is assumed.
 * @param {number} tokens
 * @param {string | undefined} override
 * @param {number} configured
 * @returns {number}
 */
export function windowSize(tokens, override, configured = DEFAULT_WINDOW) {
  const fromEnv = override !== undefined && /^\d+$/.test(override) ? Number(override) : 0;
  const chosen = fromEnv > 0 ? fromEnv : configured > 0 ? configured : DEFAULT_WINDOW;
  const base = Math.min(WINDOW_LIMITS[1], Math.max(WINDOW_LIMITS[0], chosen));
  return tokens > base ? Math.max(LARGE_WINDOW, tokens) : base;
}

/**
 * The window every event of the hook measures against (one assumption, so the events never contradict each other):
 * FACTORY_CONTEXT_WINDOW of the launch environment when set, else the smaller of the repository file's window and the
 * built-in one (an edited file cannot widen it), forced into WINDOW_LIMITS; a measure above it never switches to a larger
 * window, so a session whose real window is larger and that does not set the variable is measured, and stopped, as it is.
 * @param {string | undefined} override
 * @param {number} configured
 * @returns {number}
 */
export function hookWindow(override, configured) {
  return windowSize(0, override, Math.min(configured, DEFAULT_WINDOW));
}

/**
 * Where the window of `hookWindow` comes from, for the message of the refusal.
 * @param {number} window
 * @param {string | undefined} override
 */
export function windowNote(window, override) {
  const size = String(window).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const fromEnv = override !== undefined && /^\d+$/.test(override) && Number(override) > 0;
  return fromEnv
    ? `(window ${size} from FACTORY_CONTEXT_WINDOW)`
    : `(window ${size} assumed; a session with a larger window sets FACTORY_CONTEXT_WINDOW at launch)`;
}

/**
 * @param {number} tokens
 * @param {number} window
 */
export function percent(tokens, window) {
  return Math.floor((tokens * 100) / window);
}

/**
 * The main checkout of a project folder: a worktree under `<main>/.claude/worktrees/`
 * resolves to `<main>`.
 * @param {string} projectDir
 */
export function mainCheckout(projectDir) {
  const marker = `${sep}.claude${sep}worktrees${sep}`;
  const at = projectDir.indexOf(marker);
  return at >= 0 ? projectDir.slice(0, at) : projectDir;
}

/**
 * Where handoff files go: FACTORY_HANDOFF_DIR, or `factory-handoffs` next to the main checkout.
 * @param {string} projectDir
 * @param {string | undefined} override
 */
export function handoffDirFor(projectDir, override) {
  if (override !== undefined && override !== "") return override;
  return join(dirname(mainCheckout(projectDir)), "factory-handoffs");
}

/**
 * The machine-local tuning file, written by the cost loop (scripts/context-cost.mjs):
 * FACTORY_CONTEXT_GUARD_CONFIG, or `factory-context/context-guard.json` next to the main checkout.
 * @param {string} projectDir
 * @param {Record<string, string | undefined>} env
 */
export function localConfigPath(projectDir, env) {
  const override = env["FACTORY_CONTEXT_GUARD_CONFIG"];
  if (override !== undefined && override !== "") return override;
  return join(dirname(mainCheckout(projectDir)), "factory-context", "context-guard.json");
}

/** @param {string} path @returns {unknown} */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * The configuration in force: the repository file `.claude/context-guard.json` (defaults
 * and bounds, changed by review), then the local tuning file, kept inside the bounds.
 * @param {string} projectDir
 * @param {Record<string, string | undefined>} env
 * @returns {GuardConfig}
 */
export function loadConfig(projectDir, env) {
  const repo = readJson(join(projectDir, ".claude", "context-guard.json"));
  const repoRecord = isRecord(repo) ? repo : {};
  return resolveConfig(repoRecord["config"], readJson(localConfigPath(projectDir, env)), resolveBounds(repoRecord["bounds"]));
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

/**
 * Writes the state through a temporary file and a rename, so a concurrent reader never sees
 * a half-written file.
 * @param {string} path
 * @param {GuardState} state
 */
export function writeState(path, state) {
  const tmp = `${path}.${String(process.pid)}.${String(Date.now())}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/**
 * Removes state files older than the TTL. Another session starting at the same time may
 * remove a file first: a file gone between the listing and the check is skipped.
 * @param {string} dir
 * @param {number} now
 */
export function pruneOld(dir, now = Date.now()) {
  for (const name of readdirSync(dir)) {
    if (name === ERROR_LOG) continue;
    const path = join(dir, name);
    try {
      if (now - statSync(path).mtimeMs > STATE_TTL_MS) rmSync(path, { force: true });
    } catch (error) {
      if (!isRecord(error) || error["code"] !== "ENOENT") throw error;
    }
  }
}

/** The guard's own error log, in its state folder. */
const ERROR_LOG = "errors.log";

/**
 * The state folder: FACTORY_CONTEXT_GUARD_DIR, or `factory-context-guard` in the temp folder.
 * @param {Record<string, string | undefined>} env
 */
export function stateDir(env) {
  return env["FACTORY_CONTEXT_GUARD_DIR"] ?? join(tmpdir(), "factory-context-guard");
}

/**
 * The guard never blocks a session, but an error is not lost: one line in `errors.log` in
 * the state folder (cut back past 64 KiB) and one on stderr, which Claude Code keeps out of
 * the model's context on exit 0.
 * @param {unknown} error
 * @param {Record<string, string | undefined>} env
 * @param {number} now
 */
export function reportError(error, env, now = Date.now()) {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const line = `${new Date(now).toISOString()} ${text.replace(/\s+/g, " ")}\n`;
  try {
    const dir = stateDir(env);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, ERROR_LOG);
    let size = 0;
    try {
      size = statSync(path).size;
    } catch {
      size = 0;
    }
    if (size > ERROR_LOG_MAX_BYTES) writeFileSync(path, line);
    else appendFileSync(path, line);
  } catch {
    // Nowhere to write: stderr below still carries it.
  }
  process.stderr.write(`context-guard: ${line}`);
}

/** Tools that only read, or only stop work: allowed at the stop. */
const STOP_ALLOWED_TOOLS = new Set(["Read", "Grep", "Glob", "TaskStop", "KillShell"]);
/** Tools that write a file: allowed at the stop only inside the handoff folder or on the coordination log. */
const STOP_WRITE_TOOLS = new Set(["Write", "Edit"]);

/** @param {string} path @returns {string | null} */
function realOf(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/**
 * @param {string} child
 * @param {string} parent
 */
function isInside(child, parent) {
  const base = parent.endsWith(sep) ? parent : parent + sep;
  return child === parent || child.startsWith(base);
}

/** @param {string} path */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Whether a `Write` or `Edit` of `target` is allowed at the stop (ADR-0069): inside the
 * handoff folder, or the coordination log, decided on real paths. A path that cannot be
 * resolved is refused.
 * @param {unknown} target
 * @param {string} projectDir
 * @param {string} handoffDir
 * @param {Record<string, string | undefined>} env
 */
export function writeAllowedAtStop(target, projectDir, handoffDir, env) {
  if (typeof target !== "string" || !isAbsolute(target) || target.endsWith(sep)) return false;
  const parent = realOf(dirname(target));
  if (parent === null || isLink(target)) return false;
  const main = mainCheckout(projectDir);
  const handoff = realOf(handoffDir);
  if (handoff !== null) {
    const home = realOf(env["HOME"] ?? homedir());
    if (handoff === dirname(handoff) || handoff === home) return false;
    for (const folder of [realOf(projectDir), realOf(main)]) {
      if (folder !== null && (isInside(handoff, folder) || isInside(folder, handoff))) return false;
    }
  }
  // The coordination log is allowed when the handoff folder does not exist yet, unless the log itself is a link.
  const logPath = join(dirname(main), "factory-coord.md");
  const realLog = isLink(logPath) ? null : realOf(logPath);
  if (realLog !== null && realOf(target) === realLog) return true;
  return handoff !== null && isInside(parent, handoff);
}

/**
 * @param {number} pct
 * @param {GuardConfig} config
 * @param {string} handoffDir
 * @param {string} windowText the window note of `windowNote`
 */
export function denyMessage(pct, config, handoffDir, windowText) {
  return `[context-guard] Context at ${String(pct)} % (stop ${String(config.stop)} %): new work is refused. Write the handoff in ${handoffDir}/<task-name>.md (checklist: docs/bootstrap/context-handoff.md) and ask for a clear and a restart from it. ${windowText}`;
}

/**
 * @param {string} event
 * @param {string} text
 */
function output(event, text) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } }));
}

/**
 * PreToolUse: at the stop, refuses the call unless it is allowed. Never writes the state file.
 * @param {Record<string, unknown>} input
 * @param {Record<string, string | undefined>} env
 */
function preToolUse(input, env) {
  const tool = input["tool_name"];
  const transcript = input["transcript_path"];
  if (typeof tool !== "string" || typeof transcript !== "string" || transcript === "") return;
  const projectDir = env["CLAUDE_PROJECT_DIR"] ?? (typeof input["cwd"] === "string" ? input["cwd"] : process.cwd());
  const config = loadConfig(projectDir, env);
  const usage = latestUsage(readTail(transcript));
  if (usage === null) return;
  // The stop never lifts: one window rule for every event (hookWindow), never widened by the repository file or by the measure.
  const window = hookWindow(env["FACTORY_CONTEXT_WINDOW"], config.window);
  const pct = percent(usage.tokens, window);
  if (bandFor(pct, config) !== "stop") return;
  const handoffDir = handoffDirFor(projectDir, env["FACTORY_HANDOFF_DIR"]);
  if (STOP_ALLOWED_TOOLS.has(tool)) return;
  if (STOP_WRITE_TOOLS.has(tool)) {
    const toolInput = input["tool_input"];
    const target = isRecord(toolInput) ? toolInput["file_path"] : undefined;
    if (writeAllowedAtStop(target, projectDir, handoffDir, env)) return;
  }
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: denyMessage(pct, config, handoffDir, windowNote(window, env["FACTORY_CONTEXT_WINDOW"])) },
    }),
  );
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

  if (event === "PreToolUse") {
    preToolUse(input, env);
    return;
  }

  const dir = stateDir(env);
  mkdirSync(dir, { recursive: true });
  const path = statePath(dir, sessionId);
  const state = loadState(path);

  const projectDir = env["CLAUDE_PROJECT_DIR"] ?? (typeof input["cwd"] === "string" ? input["cwd"] : process.cwd());
  const config = loadConfig(projectDir, env);

  /** @type {{ state: GuardState, message: string | null }} */
  let result;
  if (event === "SessionStart") {
    pruneOld(dir);
    result = onSessionStart(state, typeof input["source"] === "string" ? input["source"] : "", config);
  } else if (event === "UserPromptSubmit" || event === "PostToolUse") {
    const transcript = input["transcript_path"];
    if (typeof transcript !== "string" || transcript === "") return;
    const usage = latestUsage(readTail(transcript));
    if (usage === null) return;
    const pct = percent(usage.tokens, hookWindow(env["FACTORY_CONTEXT_WINDOW"], config.window));
    result = decide(state, pct, handoffDirFor(projectDir, env["FACTORY_HANDOFF_DIR"]), config);
  } else {
    return;
  }

  if (JSON.stringify(result.state) !== JSON.stringify(state)) writeState(path, result.state);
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
    } catch (error) {
      // Fail-safe: the guard never disturbs a session, but it records what went wrong.
      reportError(error, process.env);
    }
    process.exit(0);
  });
  process.stdin.on("error", () => process.exit(0));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();
