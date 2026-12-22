import { describe, expect, it } from "vitest";
import { parseUpArgs, upgradeAction } from "../../../src/check/box-host.ts";
import { problem } from "../../../src/spec/common.ts";

/** The arguments to pass on, whether the result is the list itself or holds it under `args`; else undefined. */
function upArgs(result: unknown): unknown {
  if (Array.isArray(result)) return result;
  if (typeof result === "object" && result !== null && "args" in result) return result.args;
  return undefined;
}

/** The action, whether the result is the action itself or holds it under `action` or `kind`. */
function actionOf(result: unknown): unknown {
  if (typeof result === "string") return result;
  if (typeof result === "object" && result !== null) {
    if ("action" in result) return result.action;
    if ("kind" in result) return result.kind;
  }
  return undefined;
}

describe("parseUpArgs", () => {
  it("REQ-051/S-2/AC-7 passes the listed options on and makes a relative --status-token absolute against cwd", () => {
    expect(upArgs(parseUpArgs(["--with-ollama", "--status-token", "-"], "/w"))).toEqual(["--with-ollama", "--status-token", "-"]);
    expect(upArgs(parseUpArgs(["--status-token", "tok.txt"], "/w"))).toEqual(["--status-token", "/w/tok.txt"]);
    expect(upArgs(parseUpArgs(["--status-token", "/abs/t"], "/w"))).toEqual(["--status-token", "/abs/t"]);
  });

  it("REQ-051/S-2/AC-7 an unknown argument, a --status-token without value or with an option as value is a usage problem", () => {
    const cases: string[][] = [["ollama"], ["--status-token"], ["--status-token", "--with-ollama"]];
    for (const args of cases) {
      const result: unknown = parseUpArgs(args, "/w");
      expect({ args, passed: upArgs(result) }).toEqual({ args, passed: undefined });
      expect(JSON.stringify(result)).toMatch(/"code"/);
    }
  });
});

describe("upgradeAction", () => {
  it("REQ-051/S-2/AC-7 no problem is applied, a box behind or broken is run", () => {
    expect(actionOf(upgradeAction([]))).toBe("applied");
    expect(actionOf(upgradeAction([problem("BOX_BEHIND", "behind", 1)]))).toBe("run");
    expect(actionOf(upgradeAction([problem("BOX_USERNS", "userns", 1)]))).toBe("run");
  });

  it("REQ-051/S-2/AC-7 a box ahead, unreachable or unreadable is refused with its code", () => {
    for (const code of ["BOX_AHEAD", "BOX_UNREACHABLE", "BOX_STATUS_UNREADABLE"]) {
      const result: unknown = upgradeAction([problem(code, "refused", 1)]);
      expect({ code, action: actionOf(result) }).toEqual({ code, action: "refuse" });
      expect(JSON.stringify(result)).toContain(code);
    }
  });
});
