import { createHash } from "node:crypto";
import { withoutSecrets, type SecretRules } from "../check/secrets.ts";
import type { RunRecord } from "../measure/record.ts";
import type { GateRecord } from "../state/records.ts";
import { maskPrompt } from "../story/prompt-mask.ts";
import type { StepRecord } from "../story/steps.ts";
import type { Stage } from "./required-items.ts";

/** Bump on any change of how `buildInvocation` invokes the verifier: its flags and sandbox block are not in the prompt. */
export const VERDICT_KEY_FORMAT = 2;

export interface VerdictKeyInput {
  readonly format: number;
  readonly prompt: string;
  readonly playbook: string;
  readonly model: string;
  readonly effort: string;
  readonly claudeCodeVersion: string;
  /** The texts of the `depends_on` stories of the target, in the order of the story's `depends_on`. */
  readonly dependsOn: readonly string[];
  /** The rules the engine masks the prompt with: the key goes in a committed record, so it is made from the masked texts. */
  readonly secrets: SecretRules;
}

/** `sha256:<hex>` over every part of the verifier's input, each part length-prefixed; its secrets masked; line ends of the prompt are normalised. Pure. */
export function verdictKey(input: VerdictKeyInput): string {
  const mask = (text: string): string => withoutSecrets(text, input.secrets);
  const prompt = maskPrompt(input.prompt.replace(/\r\n/g, "\n"), input.secrets).text;
  const parts = [String(input.format), prompt, mask(input.playbook), input.model, input.effort, input.claudeCodeVersion, String(input.dependsOn.length), ...input.dependsOn.map(mask)];
  const hash = createHash("sha256");
  for (const part of parts) hash.update(`${String(Buffer.byteLength(part))}:${part}\n`);
  return `sha256:${hash.digest("hex")}`;
}

/** Whether the story file fingerprinted in the new record is the text rendered into the prompt. Pure. */
export function fingerprintMatchesPrompt(fingerprint: string | undefined, renderedFingerprint: string): boolean {
  return fingerprint === renderedFingerprint;
}

/** The latest gate record of the stage and target when it holds the key and its verifier run is on record; otherwise undefined. Pure. */
export function reusableVerdict(records: readonly GateRecord[], runs: readonly RunRecord[], steps: readonly StepRecord[], stage: Stage, target: string, key: string): GateRecord | undefined {
  const latest = records.filter((record) => record.stage === stage && record.target === target).at(-1);
  const verifier = latest?.verifier;
  if (latest === undefined || verifier === undefined || latest.overridden || verifier.key !== key || !Array.isArray(verifier.items)) return undefined;
  const runId = verifier.reused_from ?? verifier.run_id;
  const ran = runs.some((run) => run.run_id === runId && run.agent === "verifier" && run.step === "verify" && run.target === target);
  const stepped = steps.some((step) => step.step === "verify" && step.run_id === runId && step.stage === stage && step.target === target);
  return ran && stepped ? latest : undefined;
}
