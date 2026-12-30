import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, relative } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { Json } from "./review-file.ts";

/** REQ-070/S-2: the program that stands for `claude` in a review session. Run as `node review-claude.ts <config> <arguments of claude>`. */

/** What one session does, in this order. */
export interface Act {
  /** The session lists the clone, and looks for this phrase in its folder, its arguments and its environment. */
  readonly phrase?: string;
  /** It writes this list first, and waits for the description; with `phrase`, a list that is not valid comes before it. */
  readonly guarantees?: readonly string[];
  /** The entries that it changes in `files` of its `findings.json`, by path. */
  readonly files?: Readonly<Record<string, Json>>;
  /** The other keys that it sets in its `findings.json`. */
  readonly review?: Json;
  /** Sets the guarantees of its `findings.json` only when `left.json` asks for them. */
  readonly asked?: Json;
  /** Runs the lint on its file and on this other one, by the command of the session and by that of the kernel. */
  readonly lint?: Json;
  /** Moves the head of the pull request, moves its branch to a fork, prepares the next attempt by hand, or stops the command that runs the review. */
  readonly meanwhile?: "head" | "fork" | "attempt" | "stop";
  /** It displays the correction too: a file that the change put back is not in `change.diff`. */
  readonly correction?: boolean;
  /** `hang` leaves a child and never ends by itself; `gone` ends right after the list of guarantees. */
  readonly end: "finished" | "cut" | "declined" | "hang" | "gone";
  /** The model that answers, when it is not the one asked. */
  readonly model?: string;
}

export interface ClaudeConfig {
  /** The sessions in their order; the last one is done again. */
  readonly acts: readonly Act[];
  /** The folder where each session says what it saw, in `<number>.json`. */
  readonly seen: string;
  readonly journal: string;
  /** The file that the stub of `gh` prints, and the commit that `head` puts in it. */
  readonly pull: string;
  readonly moved: string;
  /** The entry of the kernel, with the environment and the folder of a command by hand. */
  readonly main: string;
  readonly env: Readonly<Record<string, string>>;
  readonly root: string;
  /** The arguments of `fx review` that prepare the next attempt. */
  readonly prepare: readonly string[];
  /** Holds the process ID of the command that runs the review. */
  readonly runner: string;
}

interface Answered {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface SessionSeen {
  readonly folder: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** The journal and the files of `input/` at the start, by name. */
  readonly journal: string;
  readonly input: Readonly<Record<string, string>>;
  /** `findings.json` at the start. */
  readonly findings: Json;
  /** What git says of the clone: its refs, its remotes, its objects and the subjects of its commits. */
  clone?: { readonly refs: string; readonly remotes: string; readonly objects: string; readonly commits: string };
  /** Where the phrase is: at the start, after the list that is not valid, and after the valid one. */
  phrase?: string[][];
  described?: boolean;
  fx?: string;
  lint?: { readonly session: Answered; readonly kernel: Answered }[];
  prepared?: Answered;
  pids?: number[];
}

const DESCRIPTION_MS = 20_000;
/** Longer than the 5 seconds between two looks at the list. */
const NEXT_LOOK_MS = 7_000;

const read = (path: string): string => readFileSync(path, "utf8");
const jsonOf = (path: string): Json => JSON.parse(read(path)) as Json;

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

function ran(command: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Answered {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  return { code: status, stdout, stderr };
}

function cloneOf(repo: string, env: NodeJS.ProcessEnv): NonNullable<SessionSeen["clone"]> {
  const git = (...args: string[]): string => execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" }).trim();
  const objects = git("cat-file", "--batch-all-objects", "--batch-check");
  const commits = objects.split("\n").filter((line) => line.includes(" commit ")).map((line) => line.split(" ")[0] ?? "");
  return { refs: git("for-each-ref"), remotes: git("remote"), objects, commits: commits.sort().join("\n") };
}

async function session(config: ClaudeConfig, args: readonly string[]): Promise<number> {
  const env = Object.fromEntries(Object.entries(process.env).map(([key, value]) => [key, value ?? ""]));
  const input = dirname((env["PATH"] ?? "").split(delimiter)[0] ?? "");
  const folder = dirname(input);
  const [cwd, repo] = [join(folder, "cwd"), join(folder, "repo")];
  // The commands of the box have git and node on the usual path; this machine may have them elsewhere.
  const tools = { ...env, PATH: [env["PATH"], dirname(process.execPath), config.env["PATH"]].join(delimiter) };

  mkdirSync(config.seen, { recursive: true });
  const number = readdirSync(config.seen).length + 1;
  const act = config.acts[Math.min(number, config.acts.length) - 1] ?? { end: "finished" };
  const texts = Object.fromEntries(readdirSync(input, { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => [name, read(join(input, name))]));
  const journal = existsSync(config.journal) ? read(config.journal) : "";
  const seen: SessionSeen = { folder, args, env, journal, input: texts, findings: jsonOf(join(cwd, "findings.json")) };
  const tell = (): void => {
    writeFileSync(join(config.seen, `${String(number)}.json`), JSON.stringify(seen));
  };
  tell();

  const asked = args[args.indexOf("--model") + 1] ?? "";
  const model = act.model ?? asked;
  const say = (event: Json): void => {
    process.stdout.write(`${JSON.stringify({ ...event, session_id: "id-0" })}\n`);
  };
  const assistant = (block: Json): void => {
    say({ type: "assistant", message: { model, id: "msg_1", type: "message", role: "assistant", content: [block], stop_reason: null }, parent_tool_use_id: null });
  };
  say({ type: "system", subtype: "init", cwd, tools: ["Bash", "Glob", "Grep", "Read"], mcp_servers: [], skills: [], slash_commands: [], permissionMode: "dontAsk", model: asked });
  assistant({ type: "text", text: saidBy(number) });

  const { phrase } = act;
  const look = (text: string): void => {
    const files = filesUnder(folder).filter((path) => readFileSync(path).includes(text));
    const told = Object.entries({ ...env, arguments: args.join("\n") }).filter(([, value]) => value.includes(text));
    seen.phrase = [...(seen.phrase ?? []), [...files.map((path) => relative(folder, path)), ...told.map(([name]) => name)]];
  };
  if (phrase !== undefined) {
    seen.clone = cloneOf(repo, tools);
    look(phrase);
    writeFileSync(join(cwd, "guarantees.json"), "[]");
    await wait(NEXT_LOOK_MS);
    look(phrase);
  }
  if (act.guarantees !== undefined) {
    writeFileSync(join(cwd, "guarantees.json"), JSON.stringify(act.guarantees));
    if (act.end === "gone") return 1;
    const until = Date.now() + DESCRIPTION_MS;
    const description = join(input, "description.md");
    while (!existsSync(description) && Date.now() < until) await wait(100);
    seen.described = existsSync(description);
    if (phrase !== undefined) look(phrase);
  }

  const entries = (seen.findings["files"] as Json[]).map((entry) => {
    const next = act.files?.[String(entry["path"])];
    return next === undefined ? entry : { path: entry["path"], ...next };
  });
  const { rest = [] } = JSON.parse(texts["left.json"] ?? "{}") as { rest?: string[] };
  const wanted = rest.includes("guarantees") ? act.asked : {};
  writeFileSync(join(cwd, "findings.json"), JSON.stringify({ ...seen.findings, ...act.review, ...wanted, files: entries }));

  if (act.lint !== undefined) {
    seen.fx = read(join(input, "bin", "fx"));
    writeFileSync(join(cwd, "wrong.json"), JSON.stringify({ ...seen.findings, ...act.review, files: entries, ...act.lint }));
    seen.lint = ["findings.json", "wrong.json"].map((file) => {
      const lint = ["review", "lint", "--repo", "../repo", "--input", "../input", "--review", file];
      return { session: ran(join(input, "bin", "fx"), lint, cwd, tools), kernel: ran(process.execPath, [config.main, ...lint], cwd, config.env) };
    });
  }
  if (act.meanwhile === "head") writeFileSync(config.pull, JSON.stringify({ ...jsonOf(config.pull), headRefOid: config.moved }));
  if (act.meanwhile === "fork") writeFileSync(config.pull, JSON.stringify({ ...jsonOf(config.pull), isCrossRepository: true }));
  if (act.meanwhile === "attempt") seen.prepared = ran(process.execPath, [config.main, "review", ...config.prepare], config.root, config.env);
  tell();

  if (act.meanwhile === "stop") {
    process.kill(Number(read(config.runner)), "SIGTERM");
    // It ends with its folder, or with the time of the test.
    for (let left = 600; left > 0 && existsSync(folder); left -= 1) await wait(100);
    return 1;
  }
  if (act.end === "hang") {
    const child = spawn("sleep", ["150"], { stdio: "ignore" });
    seen.pids = [process.pid, child.pid ?? 0];
    tell();
    await wait(150_000);
    return 1;
  }

  const shown = ["change.diff", ...(act.correction === true ? ["correction.diff"] : [])];
  assistant({ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: `cat ${shown.map((name) => `../input/${name}`).join(" ")}` } });
  say({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: shown.map((name) => texts[name] ?? "").join(""), is_error: false }] }, parent_tool_use_id: null });
  if (act.end === "cut") return 124;
  // No refusal could be produced in the probe: this event is known from the engine only.
  if (act.end === "declined") say({ type: "system", subtype: "model_refusal_no_fallback" });
  say({ type: "result", subtype: "success", is_error: false, num_turns: 2, result: "done", total_cost_usd: COST, modelUsage: { [model]: {} } });
  return 0;
}

/** The cost of each session that says one. */
export const COST = 0.25;

/** A text that the log of the session `number` alone holds. */
export const saidBy = (number: number): string => `This is the session ${String(number)} of the stub.`;

if (import.meta.main) {
  const [config = "", ...args] = process.argv.slice(2);
  process.exitCode = await session(JSON.parse(read(config)) as ClaudeConfig, args);
}
