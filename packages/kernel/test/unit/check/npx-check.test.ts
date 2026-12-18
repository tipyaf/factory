import { describe, expect, it } from "vitest";
import * as check from "../../../../../scripts/npx-check.ts";

interface SourceFile {
  readonly path: string;
  readonly text: string;
}

interface NpxProblem {
  readonly code: string;
  readonly path: string;
  readonly line: number;
  readonly message: string;
}

type NpxProblems = (files: readonly SourceFile[], dependencies: ReadonlySet<string>) => readonly NpxProblem[];

const { npxProblems } = check as unknown as { readonly npxProblems: NpxProblems };

function sh(path: string, text: string): SourceFile {
  return { path, text: `${text}\n` };
}

function problemsOf(problems: readonly NpxProblem[], path: string): NpxProblem[] {
  return problems.filter((problem) => problem.path === path);
}

function notDependency(path: string, name: string): string {
  return `${path}:1: npx of ${name}, which is not a dependency of the repository`;
}

function downloads(path: string, tool: string): string {
  return `${path}:1: ${tool} downloads a package; add it to devDependencies and use pnpm exec`;
}

describe("npxProblems", () => {
  const ac1Dependencies = new Set(["vitest", "@stryker-mutator/core", "stryker"]);

  it("REQ-043/S-2/AC-1 passes a dependency's name, a dependency's command and a loop over tool names", () => {
    const files = [sh("a.sh", "npx vitest run"), sh("b.sh", "npx stryker run"), sh("c.sh", "for b in node npm npx; do :; done")];
    expect(npxProblems(files, ac1Dependencies)).toEqual([]);
  });

  it("REQ-043/S-2/AC-1 refuses npx of a package that is not a dependency", () => {
    const files = [
      sh("a.sh", "npx vitest run"),
      sh("b.sh", "npx stryker run"),
      sh("c.sh", "for b in node npm npx; do :; done"),
      sh("d.sh", "npx cowsay hi"),
    ];
    expect(npxProblems(files, ac1Dependencies)).toEqual([
      { code: "NPX_NOT_DEPENDENCY", path: "d.sh", line: 1, message: notDependency("d.sh", "cowsay") },
    ]);
  });

  const ac2Dependencies = new Set(["vitest"]);

  it("REQ-043/S-2/AC-2 refuses every other way of writing the call, once per file at the line of its first word", () => {
    const cases: readonly (readonly [string, string, string, string | undefined])[] = [
      ["e01.sh", "npx -y cowsay", "NPX_NOT_DEPENDENCY", notDependency("e01.sh", "cowsay")],
      ["e02.sh", "npx --package=cowsay say", "NPX_NOT_DEPENDENCY", notDependency("e02.sh", "cowsay")],
      ["e03.sh", "npx -p cowsay say", "NPX_NOT_DEPENDENCY", notDependency("e03.sh", "cowsay")],
      ["e04.sh", "npx vitest@1.0.0 run", "NPX_PINNED", "e04.sh:1: npx of vitest@1.0.0 pins a version that may not be the installed one"],
      ["e05.sh", "npm exec cowsay", "NPX_NOT_DEPENDENCY", notDependency("e05.sh", "cowsay")],
      ["e06.sh", "npm x cowsay", "NPX_NOT_DEPENDENCY", notDependency("e06.sh", "cowsay")],
      ["e07.sh", "pnpx cowsay", "NPX_NOT_DEPENDENCY", notDependency("e07.sh", "cowsay")],
      ["e08.sh", "bunx cowsay", "NPX_NOT_DEPENDENCY", notDependency("e08.sh", "cowsay")],
      ["e09.sh", "pnpm dlx vitest", "NPX_DLX", downloads("e09.sh", "pnpm dlx")],
      ["e10.sh", "yarn dlx vitest", "NPX_DLX", downloads("e10.sh", "yarn dlx")],
      ["e11.sh", "npx $TOOL", "NPX_UNCHECKABLE", "e11.sh:1: npx of $TOOL cannot be checked"],
      ["e12.sh", 'sh -c "npx cowsay"', "NPX_NOT_DEPENDENCY", notDependency("e12.sh", "cowsay")],
      ["e13.sh", "npx \\\n  cowsay", "NPX_NOT_DEPENDENCY", notDependency("e13.sh", "cowsay")],
      ["e14.sh", "bun x cowsay", "NPX_NOT_DEPENDENCY", notDependency("e14.sh", "cowsay")],
      ["e15.sh", "npm create vite", "NPX_DLX", downloads("e15.sh", "npm create")],
      ["e16.sh", "npm init vite", "NPX_DLX", downloads("e16.sh", "npm init")],
      ["e17.sh", "pnpm create vite", "NPX_DLX", downloads("e17.sh", "pnpm create")],
      ["e18.sh", "yarn create vite", "NPX_DLX", downloads("e18.sh", "yarn create")],
      ["e19.sh", "bun create vite", "NPX_DLX", downloads("e19.sh", "bun create")],
      ["scripts/x.ts", 'execSync("npx cowsay");', "NPX_NOT_DEPENDENCY", undefined],
    ];
    const problems = npxProblems(
      cases.map(([path, text]) => sh(path, text)),
      ac2Dependencies,
    );
    for (const [path, text, code, message] of cases) {
      const found = problemsOf(problems, path);
      expect(found, `${path}: ${text}`).toHaveLength(1);
      expect(found[0]?.code, `${path}: ${text}`).toBe(code);
      expect(found[0]?.line, `${path}: ${text}`).toBe(1);
      if (message !== undefined) expect(found[0]?.message, `${path}: ${text}`).toBe(message);
      else expect(found[0]?.message.startsWith(`${path}:1: `), `${path}: ${text}`).toBe(true);
    }
    expect(problems).toHaveLength(cases.length);
  });

  it("REQ-043/S-2/AC-2 gives no problem for pnpm exec, npm init -y and a list of tool names", () => {
    const files = [sh("n1.sh", "pnpm exec vitest run"), sh("n2.sh", "npm init -y"), { path: "scripts/n3.ts", text: 'const tools = ["npx", "pnpx"];\n' }];
    expect(npxProblems(files, ac2Dependencies)).toEqual([]);
  });

  it("REQ-043/S-2/AC-2 refuses a pinned scoped dependency and keeps the line of the first word after a joined line", () => {
    const scoped = new Set(["@stryker-mutator/core", "stryker"]);
    const files = [
      sh("s1.sh", "npx @stryker-mutator/core run"),
      sh("s2.sh", "npx @stryker-mutator/core@8.0.0 run"),
      sh("s3.sh", "echo start\necho more\nnpx \\\n  -y \\\n  cowsay"),
      { path: "s4.sh", text: "echo start\r\nnpx \\\r\n  cowsay\r\n" },
    ];
    const problems = npxProblems(files, scoped);
    expect(problemsOf(problems, "s1.sh")).toEqual([]);
    expect(problemsOf(problems, "s2.sh")).toEqual([
      { code: "NPX_PINNED", path: "s2.sh", line: 1, message: "s2.sh:1: npx of @stryker-mutator/core@8.0.0 pins a version that may not be the installed one" },
    ]);
    expect(problemsOf(problems, "s3.sh")).toEqual([
      { code: "NPX_NOT_DEPENDENCY", path: "s3.sh", line: 3, message: "s3.sh:3: npx of cowsay, which is not a dependency of the repository" },
    ]);
    expect(problemsOf(problems, "s4.sh")).toEqual([
      { code: "NPX_NOT_DEPENDENCY", path: "s4.sh", line: 2, message: "s4.sh:2: npx of cowsay, which is not a dependency of the repository" },
    ]);
  });

  it("REQ-043/S-2/AC-5 refuses npm init with options followed by a package, and passes npm init --yes alone", () => {
    const files = [sh("g.sh", "npm init -y vite"), sh("h.sh", "npm init --yes vite my-app"), sh("i.sh", "npm init --yes")];
    const problems = npxProblems(files, new Set());
    for (const path of ["g.sh", "h.sh"]) {
      const found = problemsOf(problems, path);
      expect(found, path).toHaveLength(1);
      expect(found[0]?.code, path).toBe("NPX_DLX");
      expect(found[0]?.line, path).toBe(1);
    }
    expect(problemsOf(problems, "i.sh")).toEqual([]);
  });

  it("REQ-043/S-2/AC-1 passes a dependency's npx call followed by a closing quote and a comma", () => {
    const files = [
      { path: "package.json", text: '{\n  "scripts": {\n    "test": "npx vitest",\n    "x": "true"\n  }\n}\n' },
      { path: "scripts/a.ts", text: 'execSync("npx vitest", { stdio: "inherit" });\n' },
    ];
    expect(npxProblems(files, new Set(["vitest"]))).toEqual([]);
  });
});
