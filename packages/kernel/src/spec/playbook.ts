import {
  checkFormat,
  checkKeys,
  checkSections,
  checkValue,
  findSection,
  isNonEmptyString,
  isStringList,
  keyLine,
  problem,
} from "./common.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";

export const PLAYBOOK_STAGES = ["design", "breakdown", "architecture", "specs", "build", "acceptance"] as const;
export const PLAYBOOK_TIERS = ["frontier", "standard", "small"] as const;
export const PLAYBOOK_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const PLAYBOOK_CEILINGS = ["public", "internal", "confidential", "restricted"] as const;
export const PLAYBOOK_SECTIONS = ["Mission", "Inputs", "Steps", "Outputs", "Never"] as const;

const KEYS = {
  required: ["format", "agent", "stage", "tier", "effort", "capabilities", "tools", "fallback", "data_ceiling"],
  optional: [],
};

export interface PlaybookSource {
  /** File name, for example `developer.md`. */
  readonly fileName: string;
  readonly text: string;
}

function oneOf(values: readonly string[]): (value: unknown) => boolean {
  return (value) => typeof value === "string" && values.includes(value);
}

function checkAgent(file: SpecFile, expected: string): Problem[] {
  const agent = file.frontMatter["agent"];
  if (!isNonEmptyString(agent) || agent === expected) return [];
  return [problem("AGENT_MISMATCH", `\`agent\` is ${agent} but the file is ${expected}.md`, keyLine(file, "agent"))];
}

function checkEmpty(file: SpecFile): Problem[] {
  const problems: Problem[] = [];
  for (const name of PLAYBOOK_SECTIONS) {
    const section = findSection(file, name);
    if (section !== undefined && section.lines.every((line) => line.trim() === "")) {
      problems.push(problem("SECTION_EMPTY", `section \`${name}\` is empty`, section.heading));
    }
  }
  return problems;
}

/** Checks the text of one playbook file against format 1. Pure. */
export function checkPlaybook(source: PlaybookSource): readonly Problem[] {
  const read = parseSpecText(source.text);
  if (!read.ok) return read.problems;
  const file = read.file;
  const sections = checkSections(file, { required: PLAYBOOK_SECTIONS, optional: [] }).filter(
    (item) => item.code !== "SECTION_UNKNOWN",
  );
  return [
    ...checkKeys(file, KEYS),
    ...checkFormat(file),
    ...checkValue(file, "agent", isNonEmptyString, "a non-empty text"),
    ...checkAgent(file, source.fileName.replace(/\.md$/, "")),
    ...checkValue(file, "stage", oneOf(PLAYBOOK_STAGES), PLAYBOOK_STAGES.join(", ")),
    ...checkValue(file, "tier", oneOf(PLAYBOOK_TIERS), PLAYBOOK_TIERS.join(", ")),
    ...checkValue(file, "effort", oneOf(PLAYBOOK_EFFORTS), PLAYBOOK_EFFORTS.join(", ")),
    ...checkValue(file, "capabilities", isStringList, "a list of texts"),
    ...checkValue(file, "tools", isStringList, "a list of texts"),
    ...checkValue(file, "fallback", isStringList, "a list of texts"),
    ...checkValue(file, "data_ceiling", oneOf(PLAYBOOK_CEILINGS), PLAYBOOK_CEILINGS.join(", ")),
    ...sections,
    ...checkEmpty(file),
  ];
}
