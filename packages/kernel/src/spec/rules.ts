import { checkFormat, checkKeys, checkValue, isNonEmptyString, keyLine, problem } from "./common.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";

export const RULE_ID = /^[A-Z]+-\d{3,}$/;
export const RULE_KINDS = ["mandatory", "default"] as const;

const KEYS = { required: ["format", "id", "kind"], optional: ["check"] };

export interface RuleSource {
  /** File name, for example `TST-001.md`. */
  readonly fileName: string;
  readonly text: string;
}

export interface RuleCheck {
  readonly problems: readonly Problem[];
  /** The rule's ID when it is well formed. */
  readonly id?: string;
}

function checkId(file: SpecFile, expected: string): Problem[] {
  const id = file.frontMatter["id"];
  if (id === undefined) return [];
  const line = keyLine(file, "id");
  if (typeof id !== "string" || !RULE_ID.test(id)) {
    return [problem("ID_INVALID", "`id` must be upper-case letters, a dash and at least three digits", line)];
  }
  if (id !== expected) return [problem("ID_MISMATCH", `\`id\` is ${id} but the file is ${expected}.md`, line)];
  return [];
}

function checkBody(file: SpecFile): Problem[] {
  if (file.body.trim() !== "") return [];
  return [problem("BODY_EMPTY", "the rule has no text after its front matter", file.bodyLine - 1)];
}

/** Checks the text of one rule file. Pure. */
export function checkRuleSource(source: RuleSource): RuleCheck {
  const read = parseSpecText(source.text);
  if (!read.ok) return { problems: read.problems };
  const file = read.file;
  const problems = [
    ...checkKeys(file, KEYS),
    ...checkFormat(file),
    ...checkId(file, source.fileName.replace(/\.md$/, "")),
    ...checkValue(file, "kind", (value) => (RULE_KINDS as readonly unknown[]).includes(value), RULE_KINDS.join(" or ")),
    ...checkValue(file, "check", isNonEmptyString, "a command line"),
    ...checkBody(file),
  ];
  const id = file.frontMatter["id"];
  return typeof id === "string" && RULE_ID.test(id) ? { problems, id } : { problems };
}
