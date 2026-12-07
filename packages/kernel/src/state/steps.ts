import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import type { StepRecord } from "../story/steps.ts";
import { appendRecord, parseJsonLines } from "./records.ts";

export const STEPS_FILE = ".factory/state/steps.jsonl";

export async function readSteps(root: string): Promise<StepRecord[]> {
  return parseJsonLines<StepRecord>((await nodeFs.readText(join(root, STEPS_FILE))) ?? "");
}

export async function appendStep(root: string, record: StepRecord): Promise<void> {
  await appendRecord(join(root, STEPS_FILE), record);
}
