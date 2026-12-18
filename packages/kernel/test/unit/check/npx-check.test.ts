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

const { npxProblems, isScanned } = check as unknown as { readonly npxProblems: NpxProblems; readonly isScanned: (path: string) => boolean };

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

  it("REQ-043/S-2/AC-8 refuses a call whose manager has options before its subcommand, a tab, or the innit alias", () => {
    const calls: [string, string][] = [
      ["pnpm --package=cowsay dlx cowsay", "pnpm dlx"],
      ["pnpm --package cowsay dlx cowsay", "pnpm dlx"],
      ["pnpm -s dlx cowsay", "pnpm dlx"],
      ["pnpm --silent dlx cowsay", "pnpm dlx"],
      ["pnpm\tdlx cowsay", "pnpm dlx"],
      ["npm init --force vite", "npm init"],
      ["npm init -w packages/a vite", "npm init"],
      ["npm init --scope=@me vite", "npm init"],
      ["npm innit vite", "npm innit"],
    ];
    const exec = ["npm --yes exec cowsay", "npm -y exec -- cowsay", "npm --prefix . exec cowsay", "npm --package=cowsay exec say", "npm\texec cowsay"];
    const files = [...calls.map(([text], index) => sh(`d${String(index)}.sh`, text)), ...exec.map((text, index) => sh(`e${String(index)}.sh`, text))];
    const problems = npxProblems(files, new Set());
    for (const [index, [, tool]] of calls.entries()) {
      expect(problemsOf(problems, `d${String(index)}.sh`).map((problem) => [problem.code, problem.message])).toEqual([["NPX_DLX", downloads(`d${String(index)}.sh`, tool)]]);
    }
    for (const index of exec.keys()) {
      expect(problemsOf(problems, `e${String(index)}.sh`).map((problem) => [problem.code, problem.line])).toEqual([["NPX_NOT_DEPENDENCY", 1]]);
    }
    const quiet = npxProblems([sh("a.sh", "npm run create x"), sh("b.sh", "npm install exec"), sh("c.sh", "npm init --scope=@me")], new Set());
    expect(quiet).toEqual([]);
  });

  it("REQ-043/S-2/AC-9 refuses pnx, pn dlx and pn create", () => {
    const problems = npxProblems([sh("a.sh", "pnx cowsay"), sh("b.sh", "pn dlx cowsay"), sh("c.sh", "pn create vite")], new Set());
    expect(problems.map((problem) => [problem.code, problem.message])).toEqual([
      ["NPX_DLX", downloads("a.sh", "pnx")],
      ["NPX_DLX", downloads("b.sh", "pn dlx")],
      ["NPX_DLX", downloads("c.sh", "pn create")],
    ]);
  });

  it("REQ-043/S-2/AC-10 refuses a call written with a path, another letter case, quotes or a redirection", () => {
    const texts = ["./node_modules/.bin/npx cowsay", "/usr/local/bin/npx cowsay", '"npx" cowsay', "'npx' cowsay", "NPX cowsay", "NPM EXEC cowsay", "npx </dev/null cowsay"];
    const problems = npxProblems([...texts.map((text, index) => sh(`f${String(index)}.sh`, text)), sh("g.sh", "/usr/local/bin/npx vitest run")], new Set(["vitest"]));
    for (const index of texts.keys()) {
      expect(problemsOf(problems, `f${String(index)}.sh`).map((problem) => [problem.code, problem.message])).toEqual([["NPX_NOT_DEPENDENCY", notDependency(`f${String(index)}.sh`, "cowsay")]]);
    }
    expect(problemsOf(problems, "g.sh")).toEqual([]);
  });

  it("REQ-043/S-2/AC-11 scans the file kinds that run commands and nothing else", () => {
    const scanned = [".github/workflows/ci.yml", ".githooks/pre-push", "packages/kernel/playbooks/test-author.md", ".factory/profiles/node-ts.yaml", ".claude/settings.json", "box/install.sh", "scripts/a.ts", "scripts/preflight.ts", "packages/kernel/src/a.ts", "package.json", "packages/kernel/package.json", "a.sh"];
    const left = ["scripts/test/a.ts", "scripts/npx-check.ts", "node_modules/x/a.sh", "docs/a.md"];
    expect(scanned.filter((path) => !isScanned(path))).toEqual([]);
    expect(left.filter((path) => isScanned(path))).toEqual([]);
  });
});
