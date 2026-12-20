import { posix } from "node:path";
import { isUnderGlobs } from "../check/decisions.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { StoryKind } from "../spec/story.ts";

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

export interface PredictedTestFolderInput {
  readonly predictedFiles: readonly string[];
  readonly componentPath: string;
  readonly kind: StoryKind;
}

const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;

/** Refuses each predicted support file under the component's test folder, which no developer run can write (TST-002). Pure. */
export function predictedInTestFolder(input: PredictedTestFolderInput): Problem[] {
  const { predictedFiles, componentPath, kind } = input;
  if (kind === "tests") return [];
  const folder = `${posix.normalize(componentPath)}/test/`;
  return predictedFiles
    .filter((path) => posix.normalize(path).startsWith(folder) && !TEST_FILE.test(path))
    .map((path) =>
      problem(
        "PREDICTED_FILE_IN_TEST_FOLDER",
        `\`${path}\` is a support file under \`${componentPath}/test/\`, which no developer run can write; name it in the story's Notes as the test author's or a person's file and leave it out of predicted_files`,
        1,
      ),
    );
}
