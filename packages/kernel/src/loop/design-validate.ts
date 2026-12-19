import { join } from "node:path";
import { projectLevel } from "../cli/commands/gate.ts";
import { nodeFs } from "../cli/node-fs.ts";
import { gateStatus } from "../gate/run.ts";
import { git } from "../git/git.ts";
import { problem } from "../spec/common.ts";
import { readDossier } from "../spec/dossier.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { GATES_FILE, parseJsonLines, type GateRecord } from "../state/records.ts";
import { appendStep } from "../state/steps.ts";
import { planValidation, validationRecord, validationSummary } from "../story/design.ts";

export interface ValidateDesignInput {
  readonly root: string;
  readonly request: string;
  readonly interactive: boolean;
  readonly agentRun: boolean;
  /** The time of the record, as an ISO string. */
  readonly now: string;
  readonly say: (line: string) => void;
  /** Shows the prompt and returns the typed line, or `undefined` at the end of input. */
  readonly confirm: (prompt: string) => Promise<string | undefined>;
}

const PROMPT = 'type "validate" to validate this dossier: ';

async function userName(root: string): Promise<string> {
  try {
    const name = (await git(["config", "user.name"], root)).stdout.trim();
    return name === "" ? "unknown" : name;
  } catch {
    return "unknown";
  }
}

/** `fx design validate`: shows the gated dossier, asks the person to type `validate` and appends the record (REQ-032/S-4). */
export async function validateDesign(input: ValidateDesignInput): Promise<{ readonly problems: Problem[] }> {
  const { root, request } = input;
  const records = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
  const gate = (await gateStatus(records, request, root, nodeFs))["design"] ?? null;
  const refused = planValidation({ request, interactive: input.interactive, agentRun: input.agentRun, gate });
  if (refused.length > 0 || gate === null) return { problems: refused };

  const folder = join(root, ".factory", "requests", request);
  const read = (name: string): Promise<string | undefined> => nodeFs.readText(join(folder, "dossier", name));
  const dossier = readDossier({ domain: await read("domain.md"), decisions: await read("decisions.md"), questions: await read("questions.md"), answers: await read("answers.md") });
  const parsed = parseSpecText((await nodeFs.readText(join(folder, "request.md"))) ?? "");
  const title = parsed.ok ? parsed.file.frontMatter["title"] : undefined;
  for (const line of validationSummary({ request, title: typeof title === "string" ? title : "", dossier, gate })) input.say(line);

  const typed = await input.confirm(PROMPT);
  if (typed?.trim() !== "validate") return { problems: [{ ...problem("DESIGN_VALIDATE_DECLINED", "the dossier was not validated", 1), path: "" }] };

  await appendStep(root, validationRecord({ at: input.now, level: await projectLevel(root), request, by: await userName(root), gate }));
  return { problems: [] };
}
