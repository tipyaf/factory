import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { examine } from "../../../src/check/review-examine.ts";
import { joinReviews, leftAfter, nextAttempt, reviewSettings, sessionCommand, sessionState } from "../../../src/check/review-session.ts";
import { conform } from "../../../src/check/review-shape.ts";
import type { Problem } from "../../../src/spec/read.ts";
import {
  cleanReview,
  CRITERION,
  edited,
  HEAD_LINE,
  incompleteReview,
  readText,
  reviewEnvelope,
  reviewRecord,
  reviewSchema,
  STORY_FILE,
  TEST_FILE,
  validReview,
  type Json,
} from "../../support/review-file.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const MODEL = "claude-sonnet-5-6";
const OTHER_MODEL = "claude-opus-5-5";

/** The events of a log of the probe in the box (Claude Code 2.1.307). */
function events(name: string): Json[] {
  const text = readFileSync(join(repoRoot, "packages/kernel/test/support/review-logs", `${name}.jsonl`), "utf8");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Json);
}

const logOf = (list: readonly Json[]): string => list.map((event) => `${JSON.stringify(event)}\n`).join("");

const FINISHED = events("finished");
const [START = {}] = FINISHED;
const RESULT = FINISHED.at(-1) ?? {};
const FINISHED_COST = 0.0808483;

const answer = (model: string, changes: Json = {}): Json => ({
  type: "assistant",
  message: { model, id: "msg_1", type: "message", role: "assistant", content: [{ type: "text", text: "I read the change." }], stop_reason: null, ...changes },
});

/** The finished log, where `model` answered. */
const answeredBy = (model: string): Json[] =>
  FINISHED.map((event) => {
    if (event["type"] === "assistant") return edited(event, "message.model", model);
    return event["type"] === "result" ? { ...event, modelUsage: { [model]: {} } } : event;
  });

/** No refusal could be produced in the probe: these logs are written from the events that the engine knows. */
const refusalEvent = (subtype: string): Json => ({ type: "system", subtype, session_id: "id-0" });
const DECLINED = [START, answer(MODEL), refusalEvent("model_refusal_no_fallback"), RESULT];
const FELL_BACK = [START, refusalEvent("model_refusal_fallback"), answer(OTHER_MODEL), { ...RESULT, modelUsage: { [OTHER_MODEL]: {} } }];

function stateOf(log: string | readonly Json[], changes: Json = {}): ReturnType<typeof sessionState> {
  const input: object = { log: typeof log === "string" ? log : logOf(log), exit: 0, model: MODEL, clone_changed: false, not_reviewed: 0, ...changes };
  return sessionState(input as Parameters<typeof sessionState>[0]);
}

describe("REQ-070/S-1 sessionState", () => {
  it("REQ-070/S-1/AC-1 names the end of each session, with the model that answered and the reported cost", () => {
    const cut = { state: "unfinished", model: MODEL, cost_usd: null, why: null };
    expect(stateOf(FINISHED)).toEqual({ state: "finished", model: MODEL, cost_usd: FINISHED_COST, why: null });
    expect(stateOf(events("cut"), { exit: 124, not_reviewed: 1 })).toEqual(cut);
    expect(stateOf(events("cut"), { exit: null, not_reviewed: 1 })).toEqual(cut);
    expect(stateOf(events("ceiling"), { exit: 1, not_reviewed: 1 })).toEqual({ state: "ceiling", model: MODEL, cost_usd: 0.0144663, why: null });
    expect(stateOf(DECLINED)).toMatchObject({ state: "declined", model: MODEL, cost_usd: FINISHED_COST });
    expect(stateOf(FELL_BACK)).toMatchObject({ state: "declined", model: OTHER_MODEL, cost_usd: FINISHED_COST });
    expect(stateOf(FINISHED, { not_reviewed: 1 })).toEqual({ state: "unfinished", model: MODEL, cost_usd: FINISHED_COST, why: null });
  });

  it("REQ-070/S-1/AC-1 gives failed, and why, for another model, one more tool, an error that says success and a changed clone", () => {
    expect(stateOf(answeredBy(OTHER_MODEL))).toEqual({ state: "failed", model: OTHER_MODEL, cost_usd: FINISHED_COST, why: "REVIEW_MODEL" });

    const tools = [...(START["tools"] as string[]), "Write"];
    const failures = [
      stateOf(FINISHED.with(0, { ...START, tools })),
      stateOf(events("unknown-model"), { exit: 1, model: "claude-sonnet-0-0" }),
      stateOf(FINISHED, { clone_changed: true }),
    ];
    expect(failures.map(({ state, model, cost_usd: cost }) => [state, model, cost])).toEqual([
      ["failed", MODEL, FINISHED_COST],
      ["failed", null, 0],
      ["failed", MODEL, FINISHED_COST],
    ]);
    const reasons = failures.map(({ why }) => why);
    expect(new Set(reasons).size).toBe(3);
    for (const why of reasons) expect(why).toMatch(/^(?!.*REVIEW_MODEL).*\S/s);
  });

  it("REQ-070/S-1/AC-1 refuses each start that is not the one asked, and a log that cannot be read", () => {
    const started = (changes: Json): Json[] => FINISHED.with(0, { ...START, ...changes });
    const lines = logOf(FINISHED).split("\n");
    for (const [name, log] of [
      ["a server", started({ mcp_servers: [{ name: "mail", status: "connected" }] })],
      ["a skill", started({ skills: ["pdf"] })],
      ["servers that are not said", started({ mcp_servers: undefined })],
      ["skills that are not said", started({ skills: undefined })],
      ["another permission mode", started({ permissionMode: "bypassPermissions" })],
      ["no start event", FINISHED.slice(1)],
      ["an empty log", ""],
      ["a broken line in the middle", lines.with(2, '{"type":').join("\n")],
    ] as const) {
      expect(stateOf(log).state, name).toBe("failed");
    }
  });

  it("REQ-070/S-1/AC-1 takes the first state that fits, in the order of the story", () => {
    const refused = [START, answer(MODEL, { stop_reason: "refusal" }), RESULT];
    const usedAnother = FINISHED.with(-1, { ...RESULT, modelUsage: { [MODEL]: {}, [OTHER_MODEL]: {} } });
    for (const [name, log, changes, state] of [
      ["a refusal in a changed clone", DECLINED, { clone_changed: true }, "failed"],
      ["a refusal with one more tool", DECLINED.with(0, { ...START, tools: [...(START["tools"] as string[]), "Write"] }), {}, "failed"],
      ["an answer that stops with a refusal", refused, {}, "declined"],
      ["a refusal, then a cut", DECLINED.slice(0, -1), { exit: 124 }, "declined"],
      ["another model, then a cut", [START, answer(OTHER_MODEL)], { exit: 124 }, "failed"],
      ["another model in modelUsage alone", usedAnother, {}, "failed"],
      ["a message of the engine", FINISHED.toSpliced(-1, 0, answer("<synthetic>")), {}, "finished"],
      ["a ceiling with every file read", events("ceiling"), { exit: 1 }, "ceiling"],
    ] as const) {
      expect(stateOf(log, changes).state, name).toBe(state);
    }
    expect(stateOf(usedAnother).why).toBe("REVIEW_MODEL");
  });

  it("REQ-070/S-1/AC-1 allows a last line that is cut, and takes only a timeout or a signal for a cut session", () => {
    const cut = logOf(events("cut"));
    const half = `${cut}{"type":"assistant","mess`;
    expect(stateOf(half, { exit: 124 })).toEqual({ state: "unfinished", model: MODEL, cost_usd: null, why: null });
    expect(stateOf(cut, { exit: 137 }).state).toBe("unfinished");
    // Another exit code without a `result` event is no cut.
    for (const exit of [0, 1, 143]) expect(stateOf(half, { exit }).state, String(exit)).toBe("failed");
  });
});

interface Left {
  readonly files: readonly string[];
  readonly rest: readonly string[];
}

/** What the first session of a run gets, in round 2: the finding `R1-1` needs a recheck. */
const ALL: Left = { files: [STORY_FILE, TEST_FILE], rest: ["guarantees", "end", CRITERION, TEST_FILE, "R1-1"] };
const NOTHING: Left = { files: [], rest: [] };
const RECHECKED: Json = { rechecks: [{ id: "R1-1", result: "open", evidence: "Nothing moved." }], missed_low: [] };
const COMPLETE: Json = { ...cleanReview(), ...RECHECKED };

/**
 * `leftAfter({ first, joined, state, kept })`: `first` is what the first session of the run was given, `joined` the joined file of
 * the attempts that gave one (null when none did), `state` that of the last attempt and `kept` the kept list of guarantees.
 */
function left(joined: Json | null, state: string, kept: readonly string[] = []): Left {
  const input: object = { first: ALL, joined, state, kept };
  const { files, rest } = leftAfter(input as Parameters<typeof leftAfter>[0]);
  return { files, rest: [...rest].sort() };
}

const sorted = ({ files, rest }: Left): Left => ({ files, rest: [...rest].sort() });

const LIMITS = { minutes: 45, session_usd: 5, total_usd: 20, other_model: OTHER_MODEL };
const FILES_LEFT: Left = { files: [STORY_FILE], rest: ["end", CRITERION] };

const attempt = (state: string, changes: Json = {}): Json => ({ state, model: MODEL, cost_usd: 1, gave: true, left: FILES_LEFT, ...changes });

function next(attempts: readonly Json[], limits: Json = {}, trial = false): unknown {
  const list: object = attempts.map((item, index) => ({ attempt: index + 1, ...item }));
  const all: object = { ...LIMITS, ...limits };
  return nextAttempt(list as Parameters<typeof nextAttempt>[0], all as Parameters<typeof nextAttempt>[1], trial);
}

/** The reason of a stop. */
function stopOf(attempts: readonly Json[], limits: Json = {}, trial = false): string {
  const answered = next(attempts, limits, trial);
  expect(answered).toHaveProperty("stop");
  const { stop } = answered as { readonly stop: unknown };
  expect(stop).toMatch(/\S/);
  return String(stop);
}

describe("REQ-070/S-1 what follows a session", () => {
  const DECLINED_ONCE = attempt("declined", { gave: false, left: ALL });

  it("REQ-070/S-1/AC-2 computes what is left from the joined file and the state of the last attempt", () => {
    expect(left(COMPLETE, "finished")).toEqual(NOTHING);
    expect(left(edited(COMPLETE, "test_proofs", [(COMPLETE["test_proofs"] as Json[])[0]]), "finished")).toEqual({ files: [], rest: [TEST_FILE] });
    // It may have seen something that it did not write.
    for (const state of ["unfinished", "ceiling", "declined"]) expect(left(COMPLETE, state), state).toEqual({ files: [], rest: ["end"] });

    const half = { ...incompleteReview(), ...RECHECKED };
    expect(left(half, "unfinished")).toEqual(sorted({ files: [STORY_FILE], rest: ["guarantees", "end", CRITERION, TEST_FILE] }));
    expect(left({ ...COMPLETE, rechecks: [] }, "finished")).toEqual({ files: [], rest: ["R1-1"] });
    expect(left(null, "declined")).toEqual(sorted(ALL));

    const [{ guarantee }] = COMPLETE["guarantees"] as [{ readonly guarantee: string }];
    expect(left(COMPLETE, "finished", [guarantee])).toEqual(NOTHING);
    expect(left(COMPLETE, "finished", [guarantee, "The half of zero is zero."])).toEqual({ files: [], rest: ["guarantees"] });
  });

  it("REQ-070/S-1/AC-2 is done with nothing left, and else starts a session for what is left only", () => {
    expect(next([attempt("finished", { left: NOTHING })])).toEqual({ done: true });
    for (const [state, rest] of [
      ["finished", { files: [], rest: [TEST_FILE] }],
      ["unfinished", { files: [], rest: ["end"] }],
      ["unfinished", FILES_LEFT],
      ["ceiling", FILES_LEFT],
    ] as const) {
      expect(next([attempt(state, { left: rest })]), state).toEqual({ start: { model: MODEL, left: rest } });
    }
    expect(next([DECLINED_ONCE])).toEqual({ start: { model: OTHER_MODEL, left: ALL } });
    // The session after a refusal is continued with its own model.
    expect(next([DECLINED_ONCE, attempt("unfinished", { model: OTHER_MODEL })])).toEqual({ start: { model: OTHER_MODEL, left: FILES_LEFT } });
  });

  it("REQ-070/S-1/AC-2 stops with a reason when no session may follow", () => {
    const cut = attempt("unfinished");
    const reasons = [
      stopOf([attempt("finished", { gave: false })]),
      stopOf([cut, cut, cut]),
      stopOf([DECLINED_ONCE, { ...DECLINED_ONCE, model: OTHER_MODEL }]),
      stopOf([attempt("failed", { gave: false })]),
      stopOf([attempt("unfinished", { cost_usd: 16 })]),
    ];
    expect(new Set(reasons).size).toBe(reasons.length);
    // A finished session without its file is no `done`, also when nothing is left.
    stopOf([attempt("finished", { gave: false, left: NOTHING })]);
  });

  it("REQ-070/S-1/AC-2 stops after one refusal in a trial, and with one model for both kinds", () => {
    stopOf([DECLINED_ONCE], {}, true);
    stopOf([DECLINED_ONCE], { other_model: null });
  });

  it("REQ-070/S-1/AC-2 starts at most two more sessions, up to the total cost and not above it", () => {
    const cut = attempt("unfinished");
    const again = { start: { model: MODEL, left: FILES_LEFT } };
    expect(next([cut, cut])).toEqual(again);
    expect(next([attempt("unfinished", { cost_usd: 15 })])).toEqual(again);
    stopOf([attempt("unfinished", { cost_usd: 15.01 })]);
    stopOf([{ ...DECLINED_ONCE, cost_usd: 15.01 }]);
    // A session without a reported cost counts as `session_usd`.
    const unknown = attempt("unfinished", { cost_usd: null });
    expect(next([unknown, unknown], { total_usd: 15 })).toEqual(again);
    stopOf([unknown, unknown], { total_usd: 14.99 });
    // Three times the ceiling is the total, though the sum of the floating numbers is a little above it.
    for (const [session, total] of [[1.1, 3.3], [2.2, 6.6]] as const) {
      expect(next([unknown, unknown], { session_usd: session, total_usd: total }), String(total)).toEqual(again);
      stopOf([unknown, unknown], { session_usd: session, total_usd: total - 0.01 });
    }
  });
});

const KIND: Json = { model: MODEL, effort: "high", minutes: 45, session_usd: 5, total_usd: 20 };
const SECTION: Json = { code: KIND, documents: { ...KIND, model: OTHER_MODEL, minutes: 20 } };
const PATHS = { repo: "/box/review/repo", input: "/box/review/input", cwd: "/box/review/cwd", tmp: "/box/review/tmp", home: "/home/ada" };

const ENV_KEYS = ["HOME", "USER", "LOGNAME", "PATH", "LANG", "TERM", "TMPDIR", "GIT_CONFIG_GLOBAL", "GIT_OPTIONAL_LOCKS", "DISABLE_AUTOUPDATER", "ENABLE_CLAUDEAI_MCP_SERVERS"];

/** The values of an option, written `--name value` or `--name=value`; undefined when it is not there. */
function valuesOf(args: readonly string[], name: string): string[] | undefined {
  const at = args.findIndex((arg) => arg === name || arg.startsWith(`${name}=`));
  if (at === -1) return undefined;
  if (args[at] !== name) return [String(args[at]).slice(name.length + 1)];
  const after = args.slice(at + 1);
  const end = after.findIndex((arg) => arg.startsWith("-"));
  return end === -1 ? after : after.slice(0, end);
}

interface SandboxSettings {
  readonly sandbox: Json & { readonly filesystem: Readonly<Record<string, readonly string[] | undefined>>; readonly network: Json };
  readonly permissions?: { readonly allow?: readonly string[]; readonly deny?: readonly string[] };
}

describe("REQ-070/S-1 the settings and the command of a session", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const command = (): ReturnType<typeof sessionCommand> => sessionCommand({ model: MODEL, effort: "high", session_usd: 5 }, PATHS);
  const codes = (value: unknown, kind: "code" | "documents" = "code"): string[] => {
    const answered = reviewSettings(value, kind);
    return "problems" in answered ? [...new Set(answered.problems.map((item: Problem) => item.code))] : [];
  };

  it("REQ-070/S-1/AC-3 reads the settings of each kind, and gives a session that has the four tools and nothing else", () => {
    expect(reviewSettings(SECTION, "code")).toEqual(KIND);
    expect(reviewSettings({ ...SECTION, gate: { decision: "ADR-0001", min_found: 0.5, max_false: 1 } }, "documents")).toEqual(SECTION["documents"]);

    const { args } = command();
    const one = (name: string): string | undefined => valuesOf(args, name)?.join(",");
    expect(args.some((arg: string) => arg === "-p" || arg === "--print")).toBe(true);
    expect(one("--tools")?.split(",").sort()).toEqual(["Bash", "Glob", "Grep", "Read"]);
    expect([one("--model"), one("--effort"), one("--max-budget-usd")]).toEqual([MODEL, "high", "5"]);
    expect([one("--output-format"), one("--permission-mode"), one("--setting-sources")]).toEqual(["stream-json", "dontAsk", ""]);
    expect(args).toEqual(expect.arrayContaining(["--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands"]));
    for (const name of ["--mcp-config", "--resume", "--continue", "--plugin-dir", "--dangerously-skip-permissions"]) expect(valuesOf(args, name), name).toBeUndefined();
  });

  it("REQ-070/S-1/AC-3 closes the network, the home folder, the clone and the input", () => {
    const { args } = command();
    const { sandbox, permissions = {} } = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as SandboxSettings;
    expect(sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, network: { allowedDomains: [], strictAllowlist: true } });
    expect(sandbox["excludedCommands"] ?? []).toEqual([]);
    const { denyRead = [], allowRead = [], denyWrite = [], allowWrite = [] } = sandbox.filesystem;
    expect(denyRead.some((path) => ["~", "~/", PATHS.home, `${PATHS.home}/`].includes(path))).toBe(true);
    expect(allowRead.filter((path) => path === "/" || path.startsWith("~") || path.startsWith("/home"))).toEqual([]);
    expect(denyWrite).toEqual(expect.arrayContaining([PATHS.repo, PATHS.input]));
    expect(allowWrite.filter((path) => path !== PATHS.cwd && path !== PATHS.tmp)).toEqual([]);

    // The sandbox confines the commands only: a rule must not open the other tools on every path.
    const rules = [...(permissions.allow ?? []), ...(valuesOf(args, "--allowedTools") ?? []).flatMap((value) => value.split(","))];
    const opened = rules.filter((rule) => ["Read", "Glob", "Grep"].includes(rule));
    const closed = (permissions.deny ?? []).some((rule) => rule.startsWith("Read(") && (rule.includes(PATHS.home) || rule.includes("~")));
    expect(opened.length === 0 || closed).toBe(true);
    expect(rules.filter((rule) => /^(?:Write|Edit|WebFetch|WebSearch)\b/.test(rule))).toEqual([]);
  });

  it("REQ-070/S-1/AC-3 has every protection of the review that runs in the box today", () => {
    const paths = { ...PATHS, installed: "/box/review/installed" };
    const { args, env } = sessionCommand({ model: MODEL, effort: "high", session_usd: 5 }, paths);
    expect(args).toEqual(expect.arrayContaining(["--safe-mode", "--restricted", "--no-chrome"]));
    expect(valuesOf(args, "--permission-prompts")).toEqual(["none"]);
    expect(valuesOf(args, "--add-dir")).toEqual([paths.repo, paths.input, paths.installed]);
    expect(valuesOf(command().args, "--add-dir")).toEqual([PATHS.repo, PATHS.input]);
    expect(env["CLAUDE_CODE_DISABLE_ARTIFACT"]).toBe("1");

    // A session must not read the folder of another one, which lies in the temporary folder of the box too.
    const { sandbox, permissions } = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as SandboxSettings;
    const { denyRead, allowRead, allowWrite, denyWrite } = sandbox.filesystem;
    expect(denyRead).toEqual(expect.arrayContaining(["~/", "/tmp", "/var/tmp"]));
    expect(allowRead).toEqual(expect.arrayContaining([paths.repo, paths.input, paths.installed]));
    expect(allowWrite).toEqual([paths.cwd, paths.tmp]);
    expect(denyWrite).toEqual([paths.repo, paths.input, paths.installed]);
    expect(permissions?.deny).toEqual(["Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Agent"]);
  });

  it("REQ-070/S-1/AC-3 gives an environment that copies nothing from the caller", () => {
    const { env } = command();
    const others = Object.keys(env).filter((key) => !key.startsWith("CLAUDE_CODE_"));
    expect(others.sort()).toEqual([...ENV_KEYS].sort());
    for (const key of Object.keys(env)) expect(key).not.toMatch(/TOKEN|SECRET|AUTH|KEY/);
    expect([env["HOME"], env["USER"], env["LOGNAME"], env["TMPDIR"]]).toEqual([PATHS.home, "ada", "ada", PATHS.tmp]);
    expect(env["PATH"]?.split(":")[0]).toBe(`${PATHS.input}/bin`);
    expect(["1", "true"]).not.toContain(env["ENABLE_CLAUDEAI_MCP_SERVERS"]);

    for (const key of [...ENV_KEYS, "GH_TOKEN", "FX_ACTOR", "FX_REVIEW_RECORDS", "CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "of-the-caller");
    const again = command();
    expect(again.env).toEqual(env);
    expect(JSON.stringify(again)).not.toContain("of-the-caller");
  });

  it("REQ-070/S-1/AC-3 refuses settings with a missing or unknown key, an alias or an amount that is not above 0", () => {
    const amounts = ["minutes", "session_usd", "total_usd"].flatMap((key) => [0, -1, "5"].map((value): readonly [string, unknown] => [`code.${key}`, value]));
    const faults: readonly (readonly [path: string, next: unknown])[] = [
      ...Object.keys(KIND).map((key): readonly [string, unknown] => [`code.${key}`, undefined]),
      ...amounts,
      ["code.limit", 1],
      ["draft", KIND],
      ["code", undefined],
      ["code.model", "sonnet@latest"],
    ];
    for (const [path, value] of faults) expect(codes(edited(SECTION, path, value)), `${path} ${String(value)}`).toEqual(["REVIEW_SETTINGS"]);
    for (const section of [undefined, null, [], "code"]) expect(codes(section), String(section)).toEqual(["REVIEW_SETTINGS"]);
    expect(codes(edited(SECTION, "documents.model", undefined), "documents")).toEqual(["REVIEW_SETTINGS"]);
  });
});

const GUIDE_FILE = "docs/guide.md";
const NOTES_FILE = "docs/notes.md";
const PLAN_FILE = "docs/plan.md";
const DOCUMENT_LINE = "Halve every number, whole or not.";
const STORY_LINE = "Then the half is exact";

/** The texts of the small change, and one line in each document. */
const read = (version: string, file: string): readonly string[] | undefined => (file.startsWith("docs/") ? [DOCUMENT_LINE] : readText(version, file));

const entry = (path: string, result: string, changes: Json = {}): Json => ({ path, read: "reviewed", result, ...changes });
const unread = (path: string): Json => ({ path, read: "not_reviewed", why: "the session ended" });

const falseStatement = (id: string, where: readonly Json[], changes: Json = {}): Json => ({
  id,
  severity: "medium",
  class: "false-statement",
  title: "The text is not true",
  where,
  problem: "The source halves the even numbers only.",
  proof: { read: "The source says so." },
  expected: "Both say the same.",
  closed_when: "The text says what the source does.",
  status: "confirmed",
  ...changes,
});
const onDocument = (file: string): Json => ({ file, line: 1, quote: DOCUMENT_LINE });
const onStory: Json = { file: STORY_FILE, line: 2, quote: STORY_LINE };
const onTest: Json = { file: TEST_FILE, line: 6, quote: HEAD_LINE };

const covering = (files: readonly string[], changes: Json = {}): Json =>
  reviewEnvelope({
    changed_files: files.map((path) => ({ path, kind: path === TEST_FILE ? "code" : "document", change: "modified" })),
    files_to_cover: files,
    ...changes,
  });

function joined(first: Json, second: Json, carried: readonly Json[] = []): Json {
  const [one, two, three]: [object, object, object] = [first, second, carried];
  const review: object = joinReviews(one as Parameters<typeof joinReviews>[0], two as Parameters<typeof joinReviews>[1], three as Parameters<typeof joinReviews>[2]);
  return review as Json;
}

function problemsOf(review: Json, changes: Json): readonly unknown[] {
  expect(conform(reviewSchema(), "review", review)).toEqual({ value: review });
  const input: object = { review, previous: [], answers: null, read, ...changes };
  return examine(input as Parameters<typeof examine>[0]).problems;
}

const fileOf = (review: Json, path: string): Json | undefined => (review["files"] as Json[]).find((file) => file["path"] === path);

describe("REQ-070/S-1 joinReviews", () => {
  it("REQ-070/S-1/AC-4 numbers the findings in order, and each name and each file follows", () => {
    const valid = validReview();
    const [ofCriterion, ofTest] = valid["test_proofs"] as [Json, Json];
    const claims = valid["claims"] as Json[];
    const seen = entry(GUIDE_FILE, "seen_not_reported", { seen: "The guide may promise too much." });
    const first = { ...valid, files: [...(valid["files"] as Json[]), seen, unread(NOTES_FILE), unread(PLAN_FILE)], test_proofs: [ofCriterion] };
    const found = [falseStatement("R1-1", [onStory, onTest]), falseStatement("R1-2", [onDocument(NOTES_FILE)])];
    const refuted = { claim: "The notes are right.", result: "refuted", finding: "R1-2" };
    const second = {
      ...valid,
      summary: "The documents say too much.",
      guarantees: [...(valid["guarantees"] as Json[]), { guarantee: "The documents agree.", tried: [{ input: "half", result: "the same" }] }],
      files: [
        entry(STORY_FILE, "reported"),
        entry(TEST_FILE, "reported"),
        entry(GUIDE_FILE, "no_defect"),
        entry(NOTES_FILE, "reported"),
        entry(PLAN_FILE, "seen_not_reported", { seen: "The same doubt as R1-1." }),
      ],
      findings: found,
      test_proofs: [{ ...ofCriterion, wrong_build: "half gives zero", caught_by: { finding: "R1-2" } }, { ...ofTest, caught_by: { finding: "R1-1" } }],
      claims: [claims[0], refuted],
      not_verified: [...(valid["not_verified"] as string[]), "The size of the numbers."],
    };
    const review = joined(first, second);

    expect(review["findings"]).toEqual([...(valid["findings"] as Json[]), { ...found[0], id: "R1-3" }, { ...found[1], id: "R1-4" }]);
    expect(review["test_proofs"]).toEqual([ofCriterion, { ...ofTest, caught_by: { finding: "R1-3" } }]);
    expect(review["claims"]).toEqual([...claims, { ...refuted, finding: "R1-4" }]);
    expect([review["guarantees"], review["not_verified"]]).toEqual([second.guarantees, second.not_verified]);
    expect(review["summary"]).toMatch(/^The change makes the half exact\.\s+The documents say too much\.$/);

    expect((review["files"] as Json[]).map((file) => file["path"]).sort()).toEqual([STORY_FILE, TEST_FILE, GUIDE_FILE, NOTES_FILE, PLAN_FILE].sort());
    expect([STORY_FILE, TEST_FILE, NOTES_FILE].map((path) => fileOf(review, path)?.["result"])).toEqual(["reported", "reported", "reported"]);
    expect([fileOf(review, GUIDE_FILE), fileOf(review, PLAN_FILE)?.["seen"]]).toEqual([seen, "The same doubt as R1-3."]);
    expect(problemsOf(review, { envelope: covering([STORY_FILE, TEST_FILE, GUIDE_FILE, NOTES_FILE, PLAN_FILE]) })).toEqual([]);

    // The texts of the test proofs and of the claims name the finding by its new number too.
    const named = joined(first, {
      ...second,
      test_proofs: [{ ...ofTest, wrong_build: "half gives 1 for zero, see R1-1", caught_by: { finding: "R1-1" } }],
      claims: [{ ...refuted, claim: "The notes are right (R1-2 says no)." }],
    });
    expect((named["test_proofs"] as Json[]).at(-1)).toEqual({ ...ofTest, wrong_build: "half gives 1 for zero, see R1-3", caught_by: { finding: "R1-3" } });
    expect((named["claims"] as Json[]).at(-1)).toEqual({ ...refuted, claim: "The notes are right (R1-4 says no).", finding: "R1-4" });
  });

  /** Round 2: `R1-1` on the test was corrected, and the high `R1-2` on the story was disputed. */
  const [MEDIUM] = validReview()["findings"] as [Json];
  const HIGH = falseStatement("R1-2", [onStory], { severity: "high", class: "wrong-logic" });
  const PROOF: Json = { command: `grep -q "half(4)" ${TEST_FILE}`, exit: 0, output: "", breaks: `echo "" > ${TEST_FILE}` };
  const CLOSED: Json = { id: "R1-1", result: "closed", evidence: "The test tries it.", where: onTest };
  const WITHDRAWN: Json = { id: "R1-2", result: "withdrawn", evidence: "No caller gives 3.", proof: PROOF };
  const STANDS: Json = { id: "R1-2", result: "stands", evidence: "A caller gives 3." };
  const missed = { where: onDocument(NOTES_FILE), text: "A word is wrong." };
  const later = (results: readonly [story: string, test: string], changes: Json): Json => ({
    ...cleanReview(),
    files: [entry(STORY_FILE, results[0]), entry(TEST_FILE, results[1]), entry(GUIDE_FILE, "reported")],
    findings: [falseStatement("R2-1", [onDocument(GUIDE_FILE)], { origin: "this_round" })],
    missed_low: [missed],
    ...changes,
  });

  it("REQ-070/S-1/AC-4 computes the result of a file again with the carried findings, in round 2", () => {
    const review = joined(later(["no_defect", "no_defect"], { rechecks: [CLOSED, WITHDRAWN] }), later(["reported", "reported"], { rechecks: [STANDS] }), [MEDIUM, HIGH]);
    expect((review["findings"] as Json[]).map((finding) => finding["id"])).toEqual(["R2-1", "R2-2"]);
    expect([STORY_FILE, TEST_FILE, GUIDE_FILE].map((path) => fileOf(review, path)?.["result"])).toEqual(["reported", "no_defect", "reported"]);
    expect(review["rechecks"]).toHaveLength(2);
    expect(review["rechecks"]).toEqual(expect.arrayContaining([CLOSED, STANDS]));
    expect(review["missed_low"]).toEqual([missed]);

    const open = [MEDIUM, HIGH].map((finding) => ({ finding, since: 1, result: "new" }));
    const files = [STORY_FILE, TEST_FILE, GUIDE_FILE];
    const [head, print] = ["d4".repeat(20), "0d".repeat(32)];
    const record = reviewRecord({ envelope: covering(files, { head }), review: { ...validReview(), findings: [MEDIUM, HIGH] }, open });
    const answers = {
      format: 1,
      answers: [
        { id: "R1-1", print, answer: "corrected", commit: "e5".repeat(20), changed: "An odd number is tried." },
        { id: "R1-2", print, answer: "disputed", evidence: "The callers give even numbers only." },
      ],
    };
    const envelope = covering(files, { round: 2, answers_sha256: print, previous: { head, record_sha256: print } });
    expect(problemsOf(review, { envelope, previous: [record], answers })).toEqual([]);
  });

  it("REQ-070/S-1/AC-4 keeps the recheck that leaves a finding open, whichever session wrote it", () => {
    const open: Json = { id: "R1-1", result: "open", evidence: "Nothing moved." };
    const tell: Json = { id: "R1-2", result: "cannot_tell", evidence: "No caller was found." };
    const results = ["no_defect", "no_defect"] as const;
    const [one, two] = [later(results, { rechecks: [CLOSED, tell] }), later(results, { rechecks: [WITHDRAWN, open] })];
    for (const review of [joined(one, two, [MEDIUM, HIGH]), joined(two, one, [MEDIUM, HIGH])]) {
      expect(review["rechecks"]).toHaveLength(2);
      expect(review["rechecks"]).toEqual(expect.arrayContaining([open, tell]));
      // Both findings are open, so their files are reported, though no session said it.
      expect([STORY_FILE, TEST_FILE].map((path) => fileOf(review, path)?.["result"])).toEqual(["reported", "reported"]);
    }
  });

  it("REQ-070/S-1/AC-4 leaves a file not reviewed only when no session read it, and keeps what either one saw", () => {
    const seen = entry(TEST_FILE, "seen_not_reported", { seen: "The test may be slow." });
    const files = (story: Json, test: Json): Json => ({ ...cleanReview(), files: [story, test] });
    const review = joined(files(unread(STORY_FILE), entry(TEST_FILE, "no_defect")), files(unread(STORY_FILE), seen));
    expect([fileOf(review, STORY_FILE)?.["read"], fileOf(review, TEST_FILE)]).toEqual(["not_reviewed", seen]);
    const swapped = joined(files(entry(STORY_FILE, "no_defect"), seen), files(unread(STORY_FILE), unread(TEST_FILE)));
    expect([fileOf(swapped, STORY_FILE), fileOf(swapped, TEST_FILE)]).toEqual([entry(STORY_FILE, "no_defect"), seen]);
  });

  it("REQ-070/S-1/AC-4 cuts the summary at the limit of the schema, and never a list", () => {
    const with40 = (name: string, letter: string): Json => ({ ...cleanReview(), summary: letter.repeat(3000), not_verified: Array.from({ length: 40 }, (_, index) => `${name} ${String(index)}`) });
    const review = joined(with40("first", "a"), with40("second", "b"));
    expect(review["summary"]).toHaveLength(4000);
    expect(review["summary"]).toMatch(/^a{3000}\s*b+/);
    expect(review["not_verified"]).toHaveLength(80);
    const answered = conform(reviewSchema(), "review", review);
    expect("problems" in answered ? answered.problems.map((item) => item.message).join("\n") : "").toContain("not_verified");
  });
});
