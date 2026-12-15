import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import * as toolchain from "../../../src/story/toolchain.ts";

interface Comparator {
  readonly op: string;
  readonly version: readonly number[];
}

type RangeResult = { readonly ok: true; readonly range: readonly Comparator[] } | { readonly ok: false; readonly problem: Problem };

interface EnvironmentInput {
  readonly node: {
    readonly version: string | null;
    readonly rangeText?: string;
    readonly range?: readonly Comparator[];
    readonly rangeFile?: string;
    readonly fixFolder?: string;
    readonly rangeProblem?: Problem;
  };
  readonly programs: readonly { readonly name: string; readonly found: boolean }[];
  readonly dependencies: { readonly folder: string; readonly present: boolean };
  readonly sandbox: { readonly platform: string; readonly sandboxExec: boolean };
}

const { readNodeRange, redEnvironmentProblems } = toolchain as unknown as {
  readonly readNodeRange: (text: string, source: "engines" | "nvmrc") => RangeResult;
  readonly redEnvironmentProblems: (input: EnvironmentInput) => Problem[];
};

const RANGE_TEXT = ">=26.14.0 <27";

function range(): readonly Comparator[] {
  const result = readNodeRange(RANGE_TEXT, "engines");
  if (!result.ok) throw new Error(`unreadable range ${RANGE_TEXT}`);
  return result.range;
}

function input(version: string | null, pnpmFound: boolean, present: boolean): EnvironmentInput {
  return {
    node: { version, rangeText: RANGE_TEXT, range: range(), rangeFile: "package.json" },
    programs: [{ name: "pnpm", found: pnpmFound }],
    dependencies: { folder: "/w/node_modules", present },
    sandbox: { platform: "darwin", sandboxExec: true },
  };
}

const DEPENDENCIES_MESSAGE = "/w/node_modules does not lead to installed dependencies. Fix: run `pnpm install` in the main checkout, then `fx story start` again";

describe("redEnvironmentProblems", () => {
  it("REQ-037/S-3/AC-1 lists the Node version, a missing program and missing dependencies, in order", () => {
    const problems = redEnvironmentProblems(input("20.14.0", false, false));
    expect(problems.map((item) => item.code)).toEqual(["TOOLCHAIN_NODE_VERSION", "TOOLCHAIN_TOOL_MISSING", "TOOLCHAIN_DEPENDENCIES_MISSING"]);
    expect(problems[0]?.message).toContain("20.14.0");
    expect(problems[0]?.message).toContain(RANGE_TEXT);
    expect(problems[1]?.message).toBe("pnpm is not on the PATH. Fix: install pnpm or add its folder to the PATH");
    expect(problems[2]?.message).toBe(DEPENDENCIES_MESSAGE);
  });

  it("REQ-037/S-3/AC-1 reports a missing node first and no Node version problem", () => {
    const problems = redEnvironmentProblems(input(null, false, false));
    expect(problems.map((item) => item.code)).toEqual(["TOOLCHAIN_TOOL_MISSING", "TOOLCHAIN_TOOL_MISSING", "TOOLCHAIN_DEPENDENCIES_MISSING"]);
    expect(problems[0]?.message).toBe("node is not on the PATH. Fix: install node or add its folder to the PATH");
    expect(problems[1]?.message).toContain("pnpm");
  });

  it("REQ-037/S-3/AC-1 finds no problem in a correct environment", () => {
    expect(redEnvironmentProblems(input("26.14.0", true, true))).toEqual([]);
  });
});
