import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { projectLevel } from "../cli/commands/gate.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { problem } from "../spec/common.ts";
import { openQuestions, readDossier, type Dossier } from "../spec/dossier.ts";
import type { Problem } from "../spec/read.ts";
import { appendStep } from "../state/steps.ts";
import { amendLines, regatedList } from "../story/amend.ts";
import { appendAnswer, ASK_PROMPT, chooseAnswer, decidedWithoutYou, DESIGN_MAX_TURNS, GATE_REASON, inNumberOrder, openMessage, renderQuestion, turnLine } from "../story/design-session.ts";
import { amendSpec } from "./amend.ts";
import { runDesigner } from "./designer.ts";
import { writeInside } from "./inside.ts";
import { recorded } from "./util.ts";

export interface DesignSessionInput {
  readonly root: string;
  readonly request: string;
  readonly interactive: boolean;
  /** Shows the prompt and returns the typed line, or `undefined` at the end of input. */
  readonly ask: (prompt: string) => Promise<string | undefined>;
  readonly say: (line: string) => void;
  /** False for `--no-gate`: the session stops before the gate. */
  readonly gate: boolean;
  /** False forces the platform answer `false`, for tests. */
  readonly followAny?: boolean;
  /** Defaults to `DESIGN_MAX_TURNS`. */
  readonly maxTurns?: number;
}

export interface DesignSessionOutcome {
  readonly problems: Problem[];
}

/** The early ends of an amendment: no gate ran and no record is made. */
const BEFORE_GATE = new Set(["AMEND_BRANCH_MERGED", "AMEND_NOTHING", "AMEND_REASON"]);

function failure(code: string, message: string): Problem {
  return { ...problem(code, message, 1), path: "" };
}

/** The dossier folder and `answers.md` must be real: a link would send an answer outside the dossier. */
async function unsafeAnswersPath(root: string, request: string): Promise<Problem | undefined> {
  const folder = join(root, ".factory", "requests", request, "dossier");
  const checks: readonly [string, "directory" | "file"][] = [
    [join(root, ".factory", "requests", request), "directory"],
    [folder, "directory"],
    [join(folder, "answers.md"), "file"],
  ];
  for (const [path, kind] of checks) {
    const info = await lstat(path).catch(() => undefined);
    if (info === undefined) continue;
    const real = kind === "directory" ? info.isDirectory() : info.isFile() && info.nlink === 1;
    if (!real) return failure("DESIGN_WRITE_COPY_UNSAFE", `${path.slice(root.length + 1)} is not a real ${kind === "file" ? "regular file with one link" : "directory"}`);
  }
  return undefined;
}

async function readCurrent(root: string, request: string): Promise<{ readonly dossier: Dossier; readonly answers: string | undefined }> {
  const read = (name: string): Promise<string | undefined> => nodeFs.readText(join(root, ".factory", "requests", request, "dossier", name));
  const answers = await read("answers.md");
  return { dossier: readDossier({ domain: await read("domain.md"), decisions: await read("decisions.md"), questions: await read("questions.md"), answers }), answers };
}

/** The gate of the session: the amendment of the request, then the `design_gated` record. */
async function gateDossier(input: DesignSessionInput): Promise<Problem[]> {
  const { root, request, say } = input;
  const outcome = await amendSpec({ root, target: request, reason: GATE_REASON });
  const problems: Problem[] = [...outcome.problems, ...outcome.gates.flatMap((record) => record.problems.map((item): Problem => ({ ...item })))];
  const ran = outcome.gates.length > 0 || !outcome.problems.some((item) => BEFORE_GATE.has(item.code));
  const regated = regatedList(outcome);
  for (const line of amendLines(request, { ok: outcome.ok, gates: outcome.gates, files: outcome.files, regated, superseded: outcome.superseded, verifierSkipped: outcome.verifierSkipped })) say(line);
  if (outcome.ok) say(`next: fx design validate ${request}`);
  else if (ran) say(`fix the files, then run fx spec amend ${request} --reason "<text>"`);
  if (ran) {
    const failed = problems.length > 0 || !outcome.ok;
    await appendStep(root, {
      at: new Date().toISOString(),
      level: await projectLevel(root),
      target: request,
      step: "design_gated",
      result: failed ? "fail" : "pass",
      ...(failed ? { problems: problems.map((item) => recorded(item)) } : {}),
    });
  }
  return problems;
}

/** `fx design <REQ-nnn>`: the designer's turns, the person's answers and the gate, until no blocking question is open (REQ-032/S-6). */
export async function runDesignSession(input: DesignSessionInput): Promise<DesignSessionOutcome> {
  const { root, request, say } = input;
  if (!input.interactive) return { problems: [failure("DESIGN_NOT_INTERACTIVE", "fx design needs a terminal on stdin and stdout")] };
  const maxTurns = input.maxTurns ?? DESIGN_MAX_TURNS;
  const answersPath = join(root, ".factory", "requests", request, "dossier", "answers.md");
  const unsafe = await unsafeAnswersPath(root, request);
  if (unsafe !== undefined) return { problems: [unsafe] };
  let current = await readCurrent(root, request);
  const said = new Set(current.dossier.decisions.map((decision) => decision.id));

  for (let turn = 1; ; turn += 1) {
    for (const question of inNumberOrder(openQuestions(current.dossier).blocking)) {
      for (const line of renderQuestion(question)) say(line);
      const typed = await input.ask(ASK_PROMPT);
      if (typed === undefined) return { problems: [failure("DESIGN_SESSION_ABORTED", `the session ended before every question was answered; run fx design ${request} again`)] };
      const text = appendAnswer({ request, text: await nodeFs.readText(answersPath), question: question.id, ...chooseAnswer(question, typed) });
      await writeInside(await realpath(root), `.factory/requests/${request}/dossier/answers.md`, text);
    }

    const run = await runDesigner({ root, request, turn, ...(input.followAny === undefined ? {} : { followAny: input.followAny }) });
    if (!run.ok) return { problems: [...run.problems] };

    current = await readCurrent(root, request);
    const open = inNumberOrder(openQuestions(current.dossier).blocking);
    say(turnLine(request, turn, open.length));
    const decided = decidedWithoutYou(current.dossier.decisions, said);
    for (const line of decided.lines) say(line);
    for (const id of decided.ids) said.add(id);
    if (open.length === 0) {
      say(`design ${request}: dossier written, ${String(turn)} turns`);
      if (!input.gate) {
        say(`next: fx spec amend ${request} --reason "<text>"`);
        return { problems: [] };
      }
      return { problems: await gateDossier(input) };
    }
    if (turn >= maxTurns) return { problems: [failure("DESIGN_SESSION_OPEN", openMessage(request, turn, open.map((question) => question.id)))] };
  }
}
