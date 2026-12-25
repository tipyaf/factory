import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isBuiltin, stripTypeScriptTypes } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { keptGuaranteeProblems } from "../../../src/check/review-examine.ts";
import type { Problem } from "../../../src/spec/read.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const KEPT = ["The half of an even number is exact.", "An odd number keeps its rest."];
const [EXACT = "", REST = ""] = KEPT;

function problemsOf(guarantees: readonly string[]): readonly Problem[] {
  const problems: readonly Problem[] = keptGuaranteeProblems(KEPT, { guarantees: guarantees.map((guarantee) => ({ guarantee, tried: [] })) });
  return problems;
}

const SOURCES = join(repoRoot, "packages/kernel/src");
const IMPORTS = [/^(?:import|export)\b[^;"']*?\bfrom\s*["']([^"']+)["']/gm, /^import\s*["']([^"']+)["']/gm, /\bimport\(\s*["']([^"']+)["']/g];

/** The files of the kernel that `entry` reaches when it runs, and every other name that it imports. The imports of types are gone by then. */
function reached(entry: string): { readonly files: readonly string[]; readonly others: readonly string[] } {
  const [files, others] = [new Set([entry]), new Set<string>()];
  for (const file of files) {
    const text = stripTypeScriptTypes(readFileSync(file, "utf8"));
    for (const [, name = ""] of IMPORTS.flatMap((pattern) => [...text.matchAll(pattern)])) {
      const path = resolve(dirname(file), name);
      if (name.startsWith(".") && path.startsWith(`${SOURCES}/`) && existsSync(path)) files.add(path);
      else others.add(name);
    }
  }
  return { files: [...files].map((file) => relative(SOURCES, file)), others: [...others] };
}

describe("REQ-070/S-2 the kept guarantees and the lint of the box", () => {
  it("REQ-070/S-2/AC-5 has no problem with a file that holds each kept guarantee and one more", () => {
    expect(problemsOf([REST, "Zero is its own half.", EXACT])).toEqual([]);
  });

  it("REQ-070/S-2/AC-5 names the kept guarantee that is missing, or that changed by one word, a space or a letter", () => {
    for (const [name, guarantees, missing] of [
      ["one is missing", [EXACT], REST],
      ["a word changed", [EXACT, REST.replace("keeps", "loses")], REST],
      ["a space more", [`${EXACT} `, REST], EXACT],
      ["another case", [EXACT.toLowerCase(), REST], EXACT],
    ] as const) {
      const problems = problemsOf(guarantees);
      expect(problems.map(({ code }) => code), name).toEqual(["REVIEW_GUARANTEE"]);
      expect(problems[0]?.message, name).toContain(missing);
    }
  });

  it("REQ-070/S-2/AC-5 reaches modules of Node and files of the kernel only from the lint of the box", () => {
    const { files, others } = reached(join(SOURCES, "cli/review-lint-main.ts"));
    expect(files).toEqual(expect.arrayContaining(["cli/review-lint-main.ts", "check/review-examine.ts", "check/review-shape.ts"]));
    expect(others.filter((name) => !isBuiltin(name))).toEqual([]);
    // The same walk finds the package that another entry needs.
    expect(reached(join(SOURCES, "cli/main.ts")).others).toContain("yaml");
  });

  it("REQ-070/S-2/AC-3 answers a wrong option in the box with the usage and exit code 2", () => {
    for (const args of [["--reviw", "findings.json"], ["findings.json"], ["--repo"], []]) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(SOURCES, "cli/review-lint-main.ts"), ...args], { encoding: "utf8" });
      expect([status, stdout, stderr], args.join(" ")).toEqual([2, "", "usage: fx review lint --repo <clone> --input <folder> --review <file>\n"]);
    }
  });
});
