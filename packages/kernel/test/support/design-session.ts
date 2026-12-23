import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CHECKLIST_TEXT, DECISIONS, DESIGN_CHECKLIST, DOMAIN, DOMAIN_TEXT, GATES, QUESTIONS } from "./design-dossier.ts";
import { git, jsonLines, PROJECT_FILES, STEPS, type FakeClaude, type FakeRun } from "./story-repo.ts";
import { withDesignerRepo, type DesignerRepo } from "./designer-repo.ts";
import type { Problem } from "../../src/spec/read.ts";

/** REQ-032/S-6: the dossiers a fake designer writes turn by turn, and a person scripted through `ask` and `say`. */

export const PROMPT = "answer (Enter takes the recommended answer): ";
export const INTEGRATION_BRANCH = "fx/REQ-010/integration";

const FRONT = ["---", "format: 1", "request: REQ-010", "---"];

export interface QuestionEntry {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  readonly blocking: boolean;
  readonly blocks: string;
  readonly recommended: string;
  /** No `Why` line when null. */
  readonly why: string | null;
  readonly rules: string;
}

export interface DecisionEntry {
  readonly id: string;
  readonly title: string;
  readonly by: "user" | "factory";
  readonly cites: string;
  readonly question?: string;
}

export function questionsText(entries: readonly QuestionEntry[]): string {
  const blocks = entries.map((entry) => [
    `### ${entry.id} — ${entry.title}`,
    `Question: ${entry.question}`,
    `Blocking: ${entry.blocking ? "yes" : "no"}`,
    `Blocks: ${entry.blocks}`,
    `Recommended: ${entry.recommended}`,
    ...(entry.why === null ? [] : [`Why: ${entry.why}`]),
    `Rules: ${entry.rules}`,
  ]);
  return `${[...FRONT, "## Questions", "", ...blocks.flatMap((block, index) => (index === 0 ? block : ["", ...block]))].join("\n")}\n`;
}

export function decisionsText(entries: readonly DecisionEntry[]): string {
  const blocks = entries.map((entry) => [
    `### ${entry.id} — ${entry.title}`,
    `Decided by: ${entry.by}`,
    `Cites: ${entry.cites}`,
    "Why: the scope needs it.",
    ...(entry.question === undefined ? [] : [`Question: ${entry.question}`]),
  ]);
  return `${[...FRONT, "## Decisions", "", ...blocks.flatMap((block, index) => (index === 0 ? block : ["", ...block]))].join("\n")}\n`;
}

export const Q1: QuestionEntry = {
  id: "Q-1",
  title: "Storage",
  question: "Where are the numbers kept?",
  blocking: true,
  blocks: "the Scope item Double a number",
  recommended: "the maintainer",
  why: "the storage decides the volumes",
  rules: "none",
};

export const Q2: QuestionEntry = {
  id: "Q-2",
  title: "Delivery",
  question: "How do results reach the caller?",
  blocking: true,
  blocks: "the Scope item Halve a number",
  recommended: "a file",
  why: "the caller reads them",
  rules: "CODE-002",
};

/** The six lines `renderQuestion` gives for `entry`. */
export function block(entry: QuestionEntry): string[] {
  return [
    `${entry.id} (blocking) ${entry.title}`,
    entry.question,
    `blocks: ${entry.blocks}`,
    `recommended: ${entry.recommended}`,
    `why: ${entry.why ?? ""}`,
    `rules: ${entry.rules}`,
  ];
}

export const D1_FACTORY: DecisionEntry = { id: "D-1", title: "Keep the numbers in memory", by: "factory", cites: "none" };

/** A designer run that writes the domain, `decisions`, `questions` and the design checklist. */
export function designerRun(decisions: readonly DecisionEntry[], questions: readonly QuestionEntry[]): FakeRun {
  return { write: designerFiles(decisions, questions) };
}

export function designerFiles(decisions: readonly DecisionEntry[], questions: readonly QuestionEntry[]): Record<string, string> {
  return {
    [DOMAIN]: DOMAIN_TEXT,
    [DECISIONS]: decisionsText(decisions),
    [QUESTIONS]: questionsText(questions),
    [DESIGN_CHECKLIST]: CHECKLIST_TEXT,
  };
}

/** A verifier run that gives `english` the verdict `refuse` with `reason` when one is given, and passes the rest. */
export function verifierRun(englishRefused?: string): FakeRun {
  const lines = ["format: 1", "items:", "  - id: request-faithful", "    verdict: pass", "  - id: rules-respected", "    verdict: pass", "  - id: english"];
  lines.push(...(englishRefused === undefined ? ["    verdict: pass"] : ["    verdict: refuse", `    reason: ${englishRefused}`]));
  return { write: { ".fx/verdict.yaml": `${lines.join("\n")}\n` } };
}

export interface Person {
  /** The prompts `ask` received, in order. */
  readonly asked: string[];
  /** The lines `say` received, in order. */
  readonly said: string[];
  /** The count of `said` lines at each call of `ask`. */
  readonly saidAtAsk: number[];
  readonly ask: (prompt: string) => Promise<string | undefined>;
  readonly say: (line: string) => void;
}

/** A person who types `answers` in order; `undefined` is an end of input. Asked past its answers, it ends the input. */
export function person(answers: readonly (string | undefined)[], onAsk?: () => Promise<void>): Person {
  const asked: string[] = [];
  const said: string[] = [];
  const saidAtAsk: number[] = [];
  return {
    asked,
    said,
    saidAtAsk,
    ask: async (prompt: string) => {
      saidAtAsk.push(said.length);
      const answer = answers[asked.length];
      asked.push(prompt);
      if (onAsk !== undefined) await onAsk();
      return answer;
    },
    say: (line: string) => {
      said.push(line);
    },
  };
}

/** What `runDesignSession` returns, as the tests read it. */
export interface SessionOutcome {
  readonly problems: readonly Problem[];
}

/**
 * Runs `call` with the fake `claude` as the engine's binary and `user` as the declared actor, then restores the environment.
 * `FX_AGENT_RUN` is removed around the call, so that a test behaves the same inside an agent run.
 */
export async function withFake<T>(fake: FakeClaude, call: () => Promise<T>): Promise<T> {
  const env = { FX_ACTOR: "user", ...fake.env };
  const saved = Object.fromEntries(["FX_AGENT_RUN", ...Object.keys(env)].map((name) => [name, process.env[name]]));
  Reflect.deleteProperty(process.env, "FX_AGENT_RUN");
  Object.assign(process.env, env);
  try {
    return await call();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  }
}

/** The repository of REQ-032/S-6/AC-2: `withDesignerRepo` with `gates.verify: [specs, design]` committed. */
export function withSessionRepo<T>(fn: (repo: DesignerRepo) => Promise<T>): Promise<T> {
  return withDesignerRepo(async (repo) => {
    const project = PROJECT_FILES[".factory/project.yaml"] ?? "";
    await writeFile(join(repo.root, ".factory", "project.yaml"), `${project}gates:\n  verify: [specs, design]\n`);
    await git(["add", ".factory/project.yaml"], repo.root);
    await git(["commit", "-q", "-m", "verify design"], repo.root);
    return fn(repo);
  });
}

export async function steps(root: string, step: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === step);
}

export async function designGates(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, GATES)).filter((record) => record["stage"] === "design");
}

/** The commits of `branch` that `main` does not hold, by subject; none when the branch does not exist. */
export async function branchCommits(root: string, branch = INTEGRATION_BRANCH): Promise<string[]> {
  if ((await git(["branch", "--list", branch], root)) === "") return [];
  const log = await git(["log", "--format=%s", `main..${branch}`], root);
  return log === "" ? [] : log.split("\n");
}

/** The paths `git status` reports as untracked or changed in the main checkout. */
export async function uncommitted(root: string): Promise<string[]> {
  const status = await git(["status", "--porcelain", "--untracked-files=all"], root);
  // `git` trims its output, so the first line may have lost the blank of its status column.
  return status === "" ? [] : status.split("\n").map((line) => line.replace(/^\s*\S{1,2}\s+/, ""));
}

export async function readText(root: string, path: string): Promise<string> {
  return readFile(join(root, path), "utf8");
}
