import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { SAST_RULE_SET } from "../../../src/check/sast-rules.ts";
import { sastRuleProblems } from "../../../src/check/sast.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const KERNEL = join(repoRoot, "packages", "kernel");
const IDS = ["code-from-value", "promisified-exec", "secret-to-fast-hash", "shell-from-value", "shell-through-helper"];

interface ShippedRule {
  readonly id: string;
  readonly languages: readonly string[];
  readonly options?: { readonly taint_interfile?: boolean };
}

/** The canary of a rule: the text of each of its files by name, and the files the rule must report in. */
function canary(id: string): { texts: Record<string, string>; found: string[] } {
  const rule = SAST_RULE_SET.rules.find((item) => item.id === id);
  if (rule === undefined) throw new Error(`no rule ${id}`);
  return { texts: Object.fromEntries(rule.canary.files.map((file) => [file.name, file.text()])), found: [...rule.canary.found].sort() };
}

/** How many of the texts match each pattern. */
function matches(texts: Readonly<Record<string, string>>, patterns: readonly RegExp[]): number[] {
  return patterns.map((pattern) => Object.values(texts).filter((text) => pattern.test(text)).length);
}

describe("REQ-062/S-2 the shipped rules", () => {
  it("REQ-062/S-2/AC-1 ships the five rules, for both languages, with data flow across files", async () => {
    const text = await readFile(join(KERNEL, "sast", "rules.yaml"), "utf8");
    expect(sastRuleProblems(text, SAST_RULE_SET)).toEqual([]);
    const { rules } = parse(text) as { readonly rules: readonly ShippedRule[] };
    expect(rules.map((rule) => rule.id).sort()).toEqual(IDS);
    for (const rule of rules) {
      expect([...rule.languages].sort(), rule.id).toEqual(["javascript", "typescript"]);
      expect(rule.options?.taint_interfile === true, rule.id).toBe(rule.id !== "promisified-exec");
    }
  });

  it("REQ-062/S-2/AC-1 has a canary per rule, and no sample stands whole in the source", async () => {
    expect(SAST_RULE_SET.rules.map((rule) => rule.id).sort()).toEqual(IDS);
    const source = await readFile(join(KERNEL, "src", "check", "sast-rules.ts"), "utf8");
    for (const id of IDS) {
      const texts = Object.entries(canary(id).texts);
      expect(texts.length, id).toBeGreaterThan(0);
      for (const [name, text] of texts) {
        expect(text.trim(), name).not.toBe("");
        for (const line of text.split("\n").filter((item) => item.includes("("))) expect(source.includes(line.trim()), `${name}: ${line}`).toBe(false);
      }
    }

    const shell = canary("shell-from-value");
    expect(Object.keys(shell.texts)).toHaveLength(4);
    expect(shell.found).toEqual(Object.keys(shell.texts).sort());
    // Named, renamed, `* as` and default: one file each.
    expect(
      matches(shell.texts, [
        /import\s*\{(?![^}]*\sas\s)[^}]*\}\s*from\s*["']node:child_process["']/,
        /import\s*\{[^}]*\sas\s[^}]*\}\s*from\s*["']node:child_process["']/,
        /import\s*\*\s*as\s+\w+\s+from\s*["']node:child_process["']/,
        /import\s+\w+\s+from\s*["']node:child_process["']/,
      ]),
    ).toEqual([1, 1, 1, 1]);

    const code = canary("code-from-value");
    expect(Object.keys(code.texts)).toHaveLength(2);
    expect(code.found).toEqual(Object.keys(code.texts).sort());
    expect(matches(code.texts, [/["']-e["']/, /["']-c["']/])).toEqual([1, 1]);

    const helper = canary("shell-through-helper");
    expect(Object.keys(helper.texts)).toHaveLength(2);
    expect(helper.found).toHaveLength(1);
    // The helper starts the program; only its caller names the shell.
    const starts = /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(/;
    const namesShell = /["'`](?:\/usr)?(?:\/bin\/)?(?:sh|bash|zsh|dash)["'`]/;
    for (const [name, text] of Object.entries(helper.texts)) {
      expect([starts.test(text), namesShell.test(text)], name).toEqual(helper.found.includes(name) ? [true, false] : [false, true]);
    }
  });
});
