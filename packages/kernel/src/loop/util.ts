import { stat } from "node:fs/promises";
import type { Problem } from "../spec/read.ts";
import type { RecordedProblem } from "../state/records.ts";

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

export function recorded(item: Problem): RecordedProblem {
  return { path: item.path ?? "", line: item.line, code: item.code, message: item.message };
}
