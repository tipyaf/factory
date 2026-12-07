import type { Problem, SpecFile } from "./read.ts";

/** An ID cited by a spec file, with the line where it is cited. */
export interface Cited {
  readonly id: string;
  readonly line: number;
}

export interface Allowed {
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

export function problem(code: string, message: string, line: number): Problem {
  return { code, message, line };
}

export function keyLine(file: SpecFile, key: string): number {
  return file.keyLines[key] ?? 1;
}

export function hasKey(file: SpecFile, key: string): boolean {
  return Object.hasOwn(file.frontMatter, key);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

export function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => isNonEmptyString(item));
}

/** `KEY_MISSING` for each absent required key, `UNKNOWN_KEY` for each key not allowed. */
export function checkKeys(file: SpecFile, allowed: Allowed): Problem[] {
  const problems: Problem[] = [];
  for (const key of allowed.required) {
    if (!hasKey(file, key)) problems.push(problem("KEY_MISSING", `missing key \`${key}\``, 1));
  }
  const known = new Set([...allowed.required, ...allowed.optional]);
  for (const key of Object.keys(file.frontMatter)) {
    if (!known.has(key)) problems.push(problem("UNKNOWN_KEY", `unknown key \`${key}\``, keyLine(file, key)));
  }
  return problems;
}

/** `FORMAT_UNSUPPORTED` unless `format` is absent or 1. */
export function checkFormat(file: SpecFile): Problem[] {
  if (!hasKey(file, "format") || file.frontMatter["format"] === 1) return [];
  const value = JSON.stringify(file.frontMatter["format"]);
  return [problem("FORMAT_UNSUPPORTED", `format ${value} is not supported; use 1`, keyLine(file, "format"))];
}

/** `VALUE_INVALID` when the key is present and its value fails the test. */
export function checkValue(file: SpecFile, key: string, valid: (value: unknown) => boolean, expected: string): Problem[] {
  if (!hasKey(file, key) || valid(file.frontMatter[key])) return [];
  return [problem("VALUE_INVALID", `\`${key}\` must be ${expected}`, keyLine(file, key))];
}

/** The IDs of a list key, with the key's line. Empty when the key is absent or not a list of strings. */
export function citedList(file: SpecFile, key: string): Cited[] {
  const value = file.frontMatter[key];
  if (!isStringList(value)) return [];
  const line = keyLine(file, key);
  return value.map((id) => ({ id, line }));
}

/**
 * Level-2 sections: `SECTION_MISSING` for an absent required one, `SECTION_UNKNOWN` for one not allowed,
 * `SECTION_ORDER` for a required one that comes after a required one it should precede.
 */
export function checkSections(file: SpecFile, allowed: Allowed): Problem[] {
  const problems: Problem[] = [];
  const sections = file.headings.filter((heading) => heading.level === 2);
  const known = new Set([...allowed.required, ...allowed.optional]);
  for (const section of sections) {
    if (!known.has(section.text)) {
      problems.push(problem("SECTION_UNKNOWN", `unknown section \`${section.text}\``, section.line));
    }
  }
  for (const name of allowed.required) {
    if (!sections.some((section) => section.text === name)) {
      problems.push(problem("SECTION_MISSING", `missing section \`${name}\``, file.bodyLine));
    }
  }
  const found = sections.filter((section) => allowed.required.includes(section.text));
  found.forEach((section, index) => {
    const rank = allowed.required.indexOf(section.text);
    const before = found.slice(index + 1).find((later) => allowed.required.indexOf(later.text) < rank);
    if (before !== undefined) {
      problems.push(
        problem("SECTION_ORDER", `section \`${section.text}\` must come after \`${before.text}\``, section.line),
      );
    }
  });
  return problems;
}

export interface Section {
  readonly heading: number;
  /** Lines after the heading, up to the next heading of level 1 or 2. */
  readonly lines: readonly string[];
  /** File line of `lines[0]`. */
  readonly startLine: number;
}

/** The first level-2 section with this title. */
export function findSection(file: SpecFile, title: string): Section | undefined {
  const index = file.headings.findIndex((heading) => heading.level === 2 && heading.text === title);
  const heading = file.headings[index];
  if (heading === undefined) return undefined;
  const next = file.headings.slice(index + 1).find((later) => later.level <= 2);
  const end = next === undefined ? file.lines.length : next.line - 1;
  return { heading: heading.line, lines: file.lines.slice(heading.line, end), startLine: heading.line + 1 };
}
