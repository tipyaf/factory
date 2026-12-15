import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as toolchain from "../../../src/story/toolchain.ts";

interface Comparator {
  readonly op: string;
  readonly version: readonly number[];
}

type RangeResult = { readonly ok: true; readonly range: readonly Comparator[] } | { readonly ok: false; readonly problem: Problem };

interface ProblemsInput {
  readonly node: {
    readonly version: string;
    readonly rangeText: string;
    readonly range: readonly Comparator[];
    readonly rangeFile: string;
    readonly fixFolder?: string;
  };
  readonly tools: readonly { readonly name: string; readonly found: boolean }[];
  readonly sandbox?: { readonly platform: string; readonly sandboxExec: boolean };
}

const { readNodeRange, satisfies, requiredTools, toolchainProblems, toolchainReport } = toolchain as unknown as {
  readonly readNodeRange: (text: string, source: "engines" | "nvmrc") => RangeResult;
  readonly satisfies: (version: string, range: readonly Comparator[]) => boolean;
  readonly requiredTools: (args: readonly string[]) => string[];
  readonly toolchainProblems: (input: ProblemsInput) => Problem[];
  readonly toolchainReport: (problems: readonly Problem[]) => string;
};

const RANGE_TEXT = ">=26.14.0 <27";

function rangeOf(text: string, source: "engines" | "nvmrc"): readonly Comparator[] {
  const result = readNodeRange(text, source);
  if (!result.ok) throw new Error(`unreadable range ${text}`);
  return result.range;
}

const ALL_TOOLS = [
  { name: "git", found: true },
  { name: "pnpm", found: true },
];

describe("readNodeRange", () => {
  it("REQ-037/S-1/AC-1 reads an engines range and a bare engines version", () => {
    expect(readNodeRange(RANGE_TEXT, "engines")).toEqual({
      ok: true,
      range: [
        { op: ">=", version: [26, 14, 0] },
        { op: "<", version: [27, 0, 0] },
      ],
    });
    expect(readNodeRange("v26", "engines")).toEqual({ ok: true, range: [{ op: "=", version: [26, 0, 0] }] });
    expect(readNodeRange(">=26.14.0  <27", "engines")).toEqual({
      ok: true,
      range: [
        { op: ">=", version: [26, 14, 0] },
        { op: "<", version: [27, 0, 0] },
      ],
    });
  });

  it("REQ-037/S-1/AC-1 reads a .nvmrc version as the range of its major", () => {
    expect(readNodeRange("26.14.0\n", "nvmrc")).toEqual({
      ok: true,
      range: [
        { op: ">=", version: [26, 14, 0] },
        { op: "<", version: [27, 0, 0] },
      ],
    });
  });

  it("REQ-037/S-1/AC-1 refuses an engines alternative and a .nvmrc tag, quoting the text", () => {
    const cases: readonly (readonly [string, "engines" | "nvmrc"])[] = [
      [">=26.14.0 || >=28", "engines"],
      ["lts/*", "nvmrc"],
    ];
    for (const [text, source] of cases) {
      const result = readNodeRange(text, source);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.problem.code).toBe("TOOLCHAIN_RANGE_UNREADABLE");
      expect(result.problem.message).toContain(text);
    }
  });
});

describe("satisfies", () => {
  it("REQ-037/S-1/AC-2 accepts versions inside the range", () => {
    const range = rangeOf(RANGE_TEXT, "engines");
    expect(satisfies("26.14.0", range)).toBe(true);
    expect(satisfies("26.100.1", range)).toBe(true);
  });

  it("REQ-037/S-1/AC-2 refuses versions outside the range, comparing parts as numbers", () => {
    const range = rangeOf(RANGE_TEXT, "engines");
    expect(satisfies("26.9.0", range)).toBe(false);
    expect(satisfies("27.0.0", range)).toBe(false);
    expect(satisfies("20.14.0", range)).toBe(false);
  });
});

describe("requiredTools", () => {
  it("REQ-037/S-1/AC-3 gives each command its own tools", () => {
    expect(requiredTools(["story", "red", "REQ-001/S-1"])).toEqual(["node", "git", "pnpm", "sandbox"]);
    expect(requiredTools(["request", "pr", "REQ-001"])).toEqual(["node", "git", "gh"]);
    expect(requiredTools(["gate", "status", "REQ-001/S-1"])).toEqual(["node", "git"]);
  });

  it("REQ-037/S-1/AC-3 gives only node to a command without tools and to no command", () => {
    expect(requiredTools(["spec", "check"])).toEqual(["node"]);
    expect(requiredTools([])).toEqual(["node"]);
  });
});

describe("toolchainProblems", () => {
  it("REQ-037/S-1/AC-4 names the Node version to use and how", () => {
    const problems = toolchainProblems({
      node: { version: "20.14.0", rangeText: RANGE_TEXT, range: rangeOf(RANGE_TEXT, "engines"), rangeFile: "package.json", fixFolder: "/work/factory" },
      tools: ALL_TOOLS,
    });
    expect(problems.map((item: Problem) => item.code)).toEqual(["TOOLCHAIN_NODE_VERSION"]);
    expect(problems[0]?.message).toBe(
      "Node 20.14.0 runs fx; package.json asks for >=26.14.0 <27. Fix: use Node 26.14.0, for example `nvm use` in /work/factory",
    );
  });

  it("REQ-037/S-1/AC-4 finds no problem when the Node version satisfies the range", () => {
    const problems = toolchainProblems({
      node: { version: "26.14.0", rangeText: RANGE_TEXT, range: rangeOf(RANGE_TEXT, "engines"), rangeFile: "package.json", fixFolder: "/work/factory" },
      tools: ALL_TOOLS,
    });
    expect(problems).toEqual([]);
  });
});

describe("toolchainReport", () => {
  it("REQ-037/S-1/AC-5 lists the Node, missing tools and sandbox problems in one message", () => {
    const problems = toolchainProblems({
      node: { version: "20.14.0", rangeText: RANGE_TEXT, range: rangeOf(RANGE_TEXT, "engines"), rangeFile: "package.json" },
      tools: [
        { name: "git", found: true },
        { name: "gh", found: false },
        { name: "pnpm", found: false },
      ],
      sandbox: { platform: "linux", sandboxExec: false },
    });
    expect(problems.map((item: Problem) => item.code)).toEqual([
      "TOOLCHAIN_NODE_VERSION",
      "TOOLCHAIN_TOOL_MISSING",
      "TOOLCHAIN_TOOL_MISSING",
      "ENGINE_SANDBOX_UNAVAILABLE",
    ]);
    expect(problems[1]?.message).toContain("gh");
    expect(problems[2]?.message).toContain("pnpm");

    const report = toolchainReport(problems);
    const lines = report.split("\n");
    expect(lines[0]).toBe("fx cannot run here: 4 problem(s)");
    expect(lines.slice(1, 5)).toEqual(problems.map((item: Problem) => `- ${item.message}`));
    expect(lines[2]).toBe("- gh is not on the PATH. Fix: install gh or add its folder to the PATH");
    expect(report.endsWith("\n")).toBe(true);
    expect(lines).toHaveLength(6);
  });

  it("REQ-037/S-1/AC-5 keeps an unreadable .nvmrc problem on one line of the report", () => {
    const result = readNodeRange("lts/*\n", "nvmrc");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const lines = toolchainReport([result.problem]).split("\n");
    expect(lines[0]).toBe("fx cannot run here: 1 problem(s)");
    expect(lines[1]).toBe(`- ${result.problem.message}`);
    expect(lines[1]).toContain("lts/*");
    expect(lines).toHaveLength(3);
  });

  it("REQ-037/S-1/AC-5 gives an empty string for no problem", () => {
    expect(toolchainReport([])).toBe("");
  });
});
