import { describe, expect, it } from "vitest";
import { parseRedCheckArgs, stopHookWantsCheck } from "../../../src/story/red-check.ts";

describe("parseRedCheckArgs", () => {
  it("REQ-058/S-3/AC-4 accepts one story target, an absolute root and an optional stop hook flag, in any order", () => {
    expect(parseRedCheckArgs(["REQ-010/S-1", "--root", "/r"])).toEqual({ ok: true, target: "REQ-010/S-1", root: "/r", stopHook: false });
    expect(parseRedCheckArgs(["--stop-hook", "--root", "/r", "REQ-010/S-1"])).toEqual({ ok: true, target: "REQ-010/S-1", root: "/r", stopHook: true });
  });

  it("REQ-058/S-3/AC-4 refuses every other line", () => {
    const refused: readonly (readonly string[])[] = [
      [],
      ["--root", "/r"],
      ["REQ-010/S-1", "REQ-010/S-2", "--root", "/r"],
      ["REQ-010", "--root", "/r"],
      ["REQ-010/S-1"],
      ["REQ-010/S-1", "--root"],
      ["REQ-010/S-1", "--root", "r"],
      ["REQ-010/S-1", "--root", "/r", "--quiet"],
    ];
    for (const args of refused) expect(parseRedCheckArgs(args), args.join(" ")).toEqual({ ok: false });
  });
});

describe("stopHookWantsCheck", () => {
  it("REQ-058/S-3/AC-5 runs the check when the stop hook is not already active", () => {
    expect(stopHookWantsCheck("{}")).toBe(true);
    expect(stopHookWantsCheck('{"stop_hook_active":false}')).toBe(true);
  });

  it("REQ-058/S-3/AC-5 skips the check when the hook is already active or its input is not a JSON object", () => {
    for (const input of ['{"stop_hook_active":true}', "not json", "null", "[]", "7"]) {
      expect(stopHookWantsCheck(input), input).toBe(false);
    }
  });
});
