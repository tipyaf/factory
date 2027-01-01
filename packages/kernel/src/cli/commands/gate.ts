import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { gated } from "../../engine/running.ts";
import { parseReasonAndCause, planOverride } from "../../gate/override.ts";
import { isStage, semanticItems, STAGES, stagesOf, targetKind, type Stage } from "../../gate/required-items.ts";
import { gateStatus, runGate } from "../../gate/run.ts";
import { specFingerprint } from "../../gate/fingerprint.ts";
import { fingerprintMatchesPrompt, reusableVerdict, VERDICT_KEY_FORMAT, verdictKey } from "../../gate/verdict-key.ts";
import { applyVerdict, readVerdict } from "../../gate/verdict.ts";
import { acceptedFromWriter, noteItems, requestAsJudged } from "../../gate/notes-items.ts";
import { pinnedVersion } from "../../engine/claude-code-run.ts";
import { noVerdict, unfinishedRun, usagePause } from "../../loop/agent.ts";
import { loadAgentSettings } from "../../loop/agent-settings.ts";
import { loadPlaybook } from "../../loop/red.ts";
import { runVerdict } from "../../loop/verdict-file.ts";
import { problem } from "../../spec/common.ts";
import { readPlan } from "../../spec/architecture.ts";
import { readDossier } from "../../spec/dossier.ts";
import { parseSpecText, type Problem } from "../../spec/read.ts";
import { readGateVerify } from "../../story/config.ts";
import { skipStep } from "../../story/bug-design.ts";
import { keptNeed, NEED_ITEM } from "../../story/need.ts";
import { requestSections } from "../../spec/request-sections.ts";
import { architectureVerdictPrompt, breakdownVerdictPrompt, designVerdictPrompt, requestVerdictPrompt, verdictPrompt } from "../../story/prompts.ts";
import { verifyStep } from "../../story/steps.ts";
import { VERDICT_FILE } from "../../story/verdict-path.ts";
import { readRunRecords } from "../../state/runs.ts";
import { loadSecretRules } from "../../state/secret-rules.ts";
import { appendStep, readSteps } from "../../state/steps.ts";
import { findFactoryRoot, readProjectLevel, readSecurityChecklistPath } from "../../spec/project.ts";
import { appendRecord, GATES_FILE, OVERRIDES_FILE, parseJsonLines, type GateRecord } from "../../state/records.ts";
import { promptTemplates } from "../../loop/prompt-templates.ts";
import { commandActor } from "../actor.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = [
  "usage: fx gate <stage> <REQ-nnn/S-n | REQ-nnn>",
  "       fx gate <stage> <REQ-nnn/S-n | REQ-nnn> --fresh   (run the verifier whatever the stored verdict says)",
  "       fx gate status <REQ-nnn/S-n | REQ-nnn>",
  '       fx gate override <stage> <REQ-nnn/S-n | REQ-nnn> --reason "<text>" --cause code|test|spec|environment|kernel',
  "",
].join("\n");

/** The line that refuses a stage on a target of the other kind; undefined when they fit. */
function kindMismatch(stage: Stage, target: string): string | undefined {
  const forRequests = stage === "design" || stage === "acceptance" || stage === "architecture" || stage === "breakdown";
  if (stage === "specs" || forRequests === (targetKind(target) === "request")) return undefined;
  return forRequests ? `stage ${stage} gates a request, not a story` : `stage ${stage} gates a story, not a request`;
}

interface Workspace {
  readonly root: string;
  readonly records: readonly GateRecord[];
}

async function openWorkspace(context: CommandContext): Promise<Workspace | undefined> {
  const root = await findFactoryRoot(process.cwd(), nodeFs);
  if (root === undefined) {
    context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
    return undefined;
  }
  const text = (await nodeFs.readText(join(root, GATES_FILE))) ?? "";
  return { root, records: parseJsonLines<GateRecord>(text) };
}

async function status(context: CommandContext, target: string): Promise<number> {
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const stages = await gateStatus(workspace.records, target, workspace.root, nodeFs);
  if (context.json) {
    context.stdout(JSON.stringify({ target, stages }) + "\n");
  } else {
    const lines = stagesOf(target).map((stage) => {
      const record = stages[stage];
      return record === null || record === undefined ? `${stage}: no valid gate` : `${stage}: pass ${record.at}${record.overridden ? " (overridden)" : ""}`;
    });
    context.stdout(lines.join("\n") + "\n");
  }
  return EXIT.ok;
}

export async function projectLevel(root: string): Promise<string> {
  return readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "") ?? "unknown";
}

export async function gitUser(cwd: string): Promise<string> {
  try {
    const { stdout } = await gated(() => promisify(execFile)("git", ["config", "user.name"], { cwd }));
    return stdout.trim() === "" ? "unknown" : stdout.trim();
  } catch {
    return "unknown";
  }
}

async function override(context: CommandContext, args: readonly string[]): Promise<number> {
  const [stage, target, ...options] = args;
  const parsed = parseReasonAndCause(options);
  if (!isStage(stage) || target === undefined || targetKind(target) === undefined || parsed === undefined) {
    context.stderr(USAGE);
    return EXIT.usage;
  }
  const mismatch = kindMismatch(stage, target);
  if (mismatch !== undefined) {
    context.stderr(`${mismatch}\n${USAGE}`);
    return EXIT.usage;
  }
  const actor = commandActor(context);
  if (actor === undefined) return EXIT.problems;
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const plan = planOverride({
    actor,
    records: workspace.records,
    stage,
    target,
    reason: parsed.reason,
    cause: parsed.cause,
    by: await gitUser(workspace.root),
    level: await projectLevel(workspace.root),
    at: new Date().toISOString(),
  });
  if (!plan.ok) {
    if (context.json) context.stdout(JSON.stringify({ problems: plan.problems }) + "\n");
    else context.stdout(plan.problems.map((item) => `${item.code} ${item.message}\n`).join(""));
    return EXIT.problems;
  }
  await appendRecord(join(workspace.root, OVERRIDES_FILE), plan.override);
  await appendRecord(join(workspace.root, GATES_FILE), plan.gate);
  if (context.json) context.stdout(JSON.stringify({ override: plan.override, gate: plan.gate }) + "\n");
  else context.stdout(`gate ${stage} ${target}: overridden by ${plan.override.by}\n`);
  return EXIT.ok;
}

function invalidVerdict(record: GateRecord, message: string, path: string = VERDICT_FILE): GateRecord {
  const { code, line } = problem("VERDICT_INVALID", message, 1);
  return { ...record, result: "fail", problems: [...record.problems, { path, line, code, message }] };
}

const STORY_FILE = /^S-[1-9]\d*\.md$/;

/** The story files of a request folder, path and text, in story number order. */
async function storyFiles(root: string, folder: string): Promise<{ readonly path: string; readonly text: string }[]> {
  const names = (await nodeFs.list(join(root, folder, "stories"))).filter((name) => STORY_FILE.test(name)).sort((a, b) => Number(a.slice(2, -3)) - Number(b.slice(2, -3)));
  return Promise.all(names.map(async (name) => ({ path: `${folder}/stories/${name}`, text: (await nodeFs.readText(join(root, folder, "stories", name))) ?? "" })));
}

const PROPOSAL_FILE = /^P-[1-9]\d*\.md$/;

/** The proposals of a request folder, path and text, in proposal number order. */
async function proposalFiles(root: string, folder: string): Promise<{ readonly path: string; readonly text: string }[]> {
  const names = (await nodeFs.list(join(root, folder, "adr"))).filter((name) => PROPOSAL_FILE.test(name)).sort((a, b) => Number(a.slice(2, -3)) - Number(b.slice(2, -3)));
  return Promise.all(names.map(async (name) => ({ path: `${folder}/adr/${name}`, text: (await nodeFs.readText(join(root, folder, "adr", name))) ?? "" })));
}

const DOSSIER_NAMES = ["domain.md", "decisions.md", "questions.md", "answers.md"] as const;

/** The input of the design verdict prompt: the dossier files that exist and the rules they cite. */
async function designPrompt(root: string, target: string, folder: string, templates: Awaited<ReturnType<typeof promptTemplates>>, items: readonly string[], checklistText: string): Promise<{ readonly prompt: string } | { readonly missing: string }> {
  const read = async (name: string): Promise<{ readonly path: string; readonly text: string } | undefined> => {
    const text = await nodeFs.readText(join(root, folder, "dossier", name));
    return text === undefined ? undefined : { path: `${folder}/dossier/${name}`, text };
  };
  const found = await Promise.all(DOSSIER_NAMES.map(read));
  const dossier = found.flatMap((file) => (file === undefined ? [] : [file]));
  const text = (name: string): string | undefined => dossier.find((file) => file.path.endsWith(`/${name}`))?.text;
  const parsed = readDossier({ domain: text("domain.md"), decisions: text("decisions.md"), questions: text("questions.md"), answers: text("answers.md") });
  const ids = [...new Set([...parsed.decisions.flatMap((item) => item.cites), ...parsed.questions.flatMap((item) => item.rules)])].sort();
  const read2 = await Promise.all(ids.map(async (id) => ({ id, path: `.factory/rules/${id}.md`, text: await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`)) })));
  const absent = read2.find((rule) => rule.text === undefined);
  if (absent !== undefined) return { missing: absent.path };
  const rules = read2.map((rule) => ({ ...rule, text: rule.text ?? "" }));
  return { prompt: designVerdictPrompt({ templates, target, request: { path: `${folder}/request.md`, text: await judgedRequest(root, target, folder) }, dossier, rules, items, checklistText }) };
}

/** The sections of `request.md` that a story cites with `request_sections`, in the order cited. */
async function citedRequestSections(root: string, folder: string, value: unknown): Promise<{ readonly heading: string; readonly text: string | undefined }[]> {
  const headings = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  if (headings.length === 0) return [];
  const texts = requestSections((await nodeFs.readText(join(root, folder, "request.md"))) ?? "", headings);
  return headings.map((heading, index) => ({ heading, text: texts[index] }));
}

/** The project's security checklist; `undefined` when none is named or it cannot be read. */
async function securityChecklist(root: string, projectText: string): Promise<{ readonly path: string; readonly text: string } | undefined> {
  const path = readSecurityChecklistPath(projectText);
  if (path === undefined) return undefined;
  const text = await nodeFs.readText(resolve(root, path)).catch(() => undefined);
  return text === undefined ? undefined : { path, text };
}

/** `request.md` for the design, breakdown and plan verdicts, without the spec writer's additions. */
async function judgedRequest(root: string, request: string, folder: string): Promise<string> {
  const text = (await nodeFs.readText(join(root, folder, "request.md"))) ?? "";
  return requestAsJudged(text, acceptedFromWriter(await readSteps(root), request));
}

interface Judged {
  readonly record: GateRecord;
  /** The usage limit or a cost cap refused the verifier run: it judged nothing, and the record is not appended. */
  readonly stopped?: Problem;
}

/** Gate layer 3: the verifier judges the semantic items of a passing record in the main checkout. */
async function verify(root: string, stage: Stage, target: string, record: GateRecord, enabled: boolean, fresh: boolean): Promise<Judged & { readonly runId?: string }> {
  if (!enabled) return { record };
  const isRequest = targetKind(target) === "request";
  const semantic = semanticItems(stage, isRequest ? "request" : "story");
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  if (record.result !== "pass" || semantic.length === 0 || !readGateVerify(projectText).includes(stage)) return { record };
  const [request = "", story = ""] = target.split("/");
  const folder = `.factory/requests/${request}`;
  const isPlan = isRequest && stage === "architecture";
  const isBreakdown = isRequest && stage === "breakdown";
  const mainPath = isPlan ? `${folder}/architecture.md` : isBreakdown ? `${folder}/breakdown.md` : isRequest ? `${folder}/request.md` : `${folder}/stories/${story}.md`;
  const mainText = (await nodeFs.readText(join(root, mainPath))) ?? "";
  const checklistText = (await nodeFs.readText(join(root, folder, "checklists", isRequest ? `${stage}.yaml` : `${stage}-${story}.yaml`))) ?? "";
  const security = isRequest && stage === "specs" ? await securityChecklist(root, projectText) : undefined;
  const asked = isRequest && stage === "specs" ? noteItems(mainText, security !== undefined) : [];
  const needPassed = isRequest && stage === "specs" && keptNeed(await readSteps(root), request, mainText)?.result === "pass";
  const items = [...semantic.filter((item) => !(needPassed && item === NEED_ITEM)), ...asked];
  const parsed = parseSpecText(mainText);
  const cited = parsed.ok ? parsed.file.frontMatter["rules"] : undefined;
  const ids = isPlan ? [...new Set(readPlan(mainText).decisions.flatMap((decision) => decision.cites))].sort() : Array.isArray(cited) ? cited.filter((item): item is string => typeof item === "string") : [];
  const texts = await Promise.all(ids.map(async (id) => ({ id, text: await nodeFs.readText(join(root, ".factory", "rules", `${id}.md`)) })));
  const rules = texts.flatMap((rule) => (rule.text === undefined && isPlan ? [] : [{ id: rule.id, text: rule.text ?? "" }]));
  const agents = await loadAgentSettings(root, new Date().toISOString());
  if (!agents.ok) return { record: invalidVerdict(record, `the agent settings are invalid: ${agents.problems.map((item) => `${item.code} ${item.message}`).join("; ")}`) };
  const verifier = await loadPlaybook("verifier", agents.settings["verifier"]);
  if (!verifier.ok) return { record: invalidVerdict(record, `the verifier playbook is invalid: ${verifier.problems.map((item) => item.message).join("; ")}`) };
  const templates = await promptTemplates();
  const design = stage === "design" && isRequest ? await designPrompt(root, target, folder, templates, items, checklistText) : undefined;
  if (design !== undefined && "missing" in design) return { record: invalidVerdict(record, `a cited rule has no file: ${design.missing}`) };
  const prompt = design !== undefined
    ? design.prompt
    : isBreakdown
    ? breakdownVerdictPrompt({ templates, target, requestPath: `${folder}/request.md`, requestText: await judgedRequest(root, request, folder), breakdownPath: mainPath, breakdownText: mainText, items, checklistText, checklistPath: `${folder}/checklists/${stage}.yaml` })
    : isPlan
    ? architectureVerdictPrompt({ templates, target, requestPath: `${folder}/request.md`, requestText: await judgedRequest(root, request, folder), planPath: mainPath, planText: mainText, proposals: await proposalFiles(root, folder), rules, items, checklistText })
    : isRequest
    ? requestVerdictPrompt({ templates, target, requestPath: mainPath, requestText: mainText, rules, stories: await storyFiles(root, folder), items, checklistText, ...(security !== undefined && asked.includes("security-line-true") ? { securityChecklist: security } : {}) })
    : verdictPrompt({ templates, target, storyPath: mainPath, storyText: mainText, rules, items, checklistText, requestSections: await citedRequestSections(root, folder, parsed.ok ? parsed.file.frontMatter["request_sections"] : undefined) });
  const dependencies = isRequest ? [] : parsed.ok ? parsed.file.frontMatter["depends_on"] : undefined;
  const dependsOn = await Promise.all((Array.isArray(dependencies) ? dependencies.filter((item): item is string => typeof item === "string") : []).map(async (id) => (await nodeFs.readText(join(root, folder, "stories", `${id}.md`))) ?? ""));
  const secrets = await loadSecretRules(root);
  if ("problems" in secrets) return { record: invalidVerdict(record, `the verifier did not run: ${secrets.problems.map((item) => item.message).join("; ")}`) };
  const key = verdictKey({ format: VERDICT_KEY_FORMAT, prompt, playbook: verifier.body, model: verifier.settings.model ?? "", effort: verifier.settings.effort ?? "", claudeCodeVersion: await pinnedVersion(), dependsOn, secrets: secrets.rules });
  if (!fresh) {
    const gates = parseJsonLines<GateRecord>((await nodeFs.readText(join(root, GATES_FILE))) ?? "");
    const reused = reusableVerdict(gates, await readRunRecords(root), await readSteps(root), stage, target, key);
    if (reused?.verifier !== undefined && fingerprintMatchesPrompt(record.fingerprints[mainPath], specFingerprint(mainText))) {
      const runId = reused.verifier.reused_from ?? reused.verifier.run_id;
      const applied = applyVerdict(record, reused.verifier.items, runId);
      return { record: { ...applied, verifier: { ...applied.verifier, key, reused_from: runId } } };
    }
  }
  const { path: verdictFile, run, text } = await runVerdict({ root, agent: "verifier", playbook: verifier.body, prompt, workdir: root, readOnlyPaths: [], target, step: "verify", attempt: 1, ...verifier.settings });
  const [paused] = await usagePause({ root, target: request, config: { level: record.level } }, () => new Date().toISOString(), run);
  const stopped = paused ?? (run.ok ? undefined : run.problems.find((item) => item.code === "COST_CAP_REACHED"));
  if (stopped !== undefined) return { record, stopped };
  if (!run.ok) return { record: invalidVerdict(record, `the verifier did not run: ${run.problems.map((item) => item.message).join("; ")}`, verdictFile) };
  if (text === undefined) return { record: invalidVerdict(record, noVerdict(run), verdictFile), runId: run.runId };
  const read = readVerdict(text, items);
  if (read.entries === undefined) {
    const failed: GateRecord = { ...record, result: "fail", problems: [...record.problems, ...read.problems.map((item) => ({ path: verdictFile, line: item.line, code: item.code, message: item.message }))] };
    return { record: failed, runId: run.runId };
  }
  const [unfinished] = unfinishedRun(run);
  if (unfinished !== undefined) return { record: invalidVerdict(record, `the verifier did not finish: ${unfinished.message}`, verdictFile), runId: run.runId };
  const applied = applyVerdict(record, read.entries, run.runId);
  return { record: { ...applied, verifier: { ...applied.verifier, key } }, runId: run.runId };
}

/**
 * Runs one gate on the files of the main checkout (layers 1 to 3) and appends its record, unless the verifier run was
 * refused; the missing checklist path when there is none.
 */
export async function recordGate(root: string, stage: Stage, target: string, options: { readonly verify?: boolean; readonly fresh?: boolean } = {}): Promise<Judged | { readonly missing: string }> {
  const text = (await nodeFs.readText(join(root, GATES_FILE))) ?? "";
  const steps = await readSteps(root);
  const outcome = await runGate({
    root,
    stage,
    target,
    fs: nodeFs,
    records: parseJsonLines<GateRecord>(text),
    steps,
    level: await projectLevel(root),
    at: new Date().toISOString(),
  });
  if (outcome.kind === "missing-checklist") return { missing: outcome.checklist };
  const verified = await verify(root, stage, target, outcome.record, options.verify ?? true, options.fresh ?? false);
  if (verified.stopped !== undefined) return verified;
  const { record, runId } = verified;
  if (runId !== undefined) await appendStep(root, verifyStep({ at: new Date().toISOString(), level: record.level, target, runId, stage, result: record.result }));
  if (outcome.skip !== undefined) {
    const step = skipStep({ steps, at: record.at, level: record.level, request: target, skip: outcome.skip });
    if (step !== undefined) await appendStep(root, step);
  }
  await appendRecord(join(root, GATES_FILE), record);
  return { record };
}

/** The line that says a verdict was reused and names the command that runs the verifier again; none for a fresh verdict. */
export function reuseLines(record: GateRecord, again = "--fresh"): string[] {
  const from = record.verifier?.reused_from;
  return from === undefined ? [] : [`verdict reused from ${from}; ${again} runs the verifier again`];
}

/** One stderr line per warning of a gate record; warnings never change the exit code. */
export function printWarnings(context: CommandContext, records: readonly GateRecord[]): void {
  for (const item of records.flatMap((record) => record.warnings ?? [])) {
    context.stderr(`warning: ${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
  }
}

async function gate(context: CommandContext, stage: string, target: string, fresh: boolean): Promise<number> {
  if (!isStage(stage)) {
    context.stderr(`unknown stage: ${stage}; use ${STAGES.join(" or ")}\n${USAGE}`);
    return EXIT.usage;
  }
  const mismatch = kindMismatch(stage, target);
  if (mismatch !== undefined) {
    context.stderr(`${mismatch}\n${USAGE}`);
    return EXIT.usage;
  }
  const workspace = await openWorkspace(context);
  if (workspace === undefined) return EXIT.usage;
  const outcome = await recordGate(workspace.root, stage, target, { fresh });
  if ("missing" in outcome) {
    context.stderr(`checklist not found: ${outcome.missing}\n`);
    return EXIT.usage;
  }
  const { record, stopped } = outcome;
  if (stopped !== undefined) {
    context.stdout(context.json ? JSON.stringify({ problems: [stopped] }) + "\n" : `${stopped.code} ${stopped.message}\n`);
    return EXIT.problems;
  }
  printWarnings(context, [record]);
  if (context.json) {
    context.stdout(JSON.stringify(record) + "\n");
  } else {
    const lines = record.problems.map((item) => `${item.path}:${String(item.line)} ${item.code} ${item.message}\n`);
    const reuse = reuseLines(record).map((line) => `${line}\n`);
    context.stdout(lines.join("") + reuse.join("") + `gate ${stage} ${target}: ${record.result}\n`);
  }
  return record.result === "pass" ? EXIT.ok : EXIT.problems;
}

/** `fx gate <stage> <target>`, `fx gate status <target>` (REQ-003/S-4) and `fx gate override` (REQ-003/S-5). */
export const gateCommand: Command = {
  name: "gate",
  summary: "Run, show or override a stage gate: gate <stage>|status|override ...",
  async run(context) {
    if (context.args[0] === "override") return override(context, context.args.slice(1));
    const [first, target, ...rest] = context.args;
    const fresh = rest.length === 1 && rest[0] === "--fresh" && first !== "status";
    if (first === undefined || target === undefined || (rest.length > 0 && !fresh) || targetKind(target) === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    return first === "status" ? status(context, target) : gate(context, first, target, fresh);
  },
};
