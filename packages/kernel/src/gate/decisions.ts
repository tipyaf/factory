import { isUnderGlobs } from "../check/decisions.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface DecisionUnitInput {
  readonly predictedFiles: readonly string[];
  readonly componentPath: string;
  readonly businessLogic: readonly string[];
  /** The `Level:` of each AC of the story. */
  readonly levels: readonly (string | null)[];
}

/** Reports a story that predicts a decision file but has no unit AC (CODE-004). Pure. */
export function decisionWithoutUnit(input: DecisionUnitInput): Problem | undefined {
  const { predictedFiles, componentPath, businessLogic, levels } = input;
  if (businessLogic.length === 0 || levels.includes("unit")) return undefined;
  const file = predictedFiles.find((path) => isUnderGlobs(path, componentPath, businessLogic));
  if (file === undefined) return undefined;
  return problem("SPEC_DECISION_NO_UNIT", `\`${file}\` is a decision file, so the story needs at least one AC of level unit`, 1);
}
