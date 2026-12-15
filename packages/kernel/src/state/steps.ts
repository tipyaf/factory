import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { liveSteps, type StepRecord } from "../story/steps.ts";
import { appendRecord, parseJsonLines } from "./records.ts";

export const STEPS_FILE = ".factory/state/steps.jsonl";

/** The records of the current attempt of each story; the file itself is never rewritten (REQ-034/S-2). */
export async function readSteps(root: string): Promise<StepRecord[]> {
  return liveSteps(parseJsonLines<StepRecord>((await nodeFs.readText(join(root, STEPS_FILE))) ?? ""));
}

export async function appendStep(root: string, record: StepRecord): Promise<void> {
  await appendRecord(join(root, STEPS_FILE), record);
}
