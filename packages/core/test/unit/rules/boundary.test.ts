import { describe, expect, it } from "vitest";
import { parseCommandLine } from "../../../src/rules/boundary.ts";

const COMMANDS = [{ name: "migrate", arguments: [] }];
const WITH_ARGUMENT = [...COMMANDS, { name: "send", arguments: ["folder"] }];

describe("REQ-059/S-2 parseCommandLine", () => {
  it("REQ-059/S-2/AC-2 a command is read with its options, before or after it, and its arguments", () => {
    expect(parseCommandLine(["--json", "migrate", "--data", "/d"], COMMANDS)).toEqual({ ok: true, name: "migrate", json: true, data: "/d", values: [] });
    expect(parseCommandLine(["--data", "/d", "migrate", "--json"], COMMANDS)).toEqual({ ok: true, name: "migrate", json: true, data: "/d", values: [] });
    expect(parseCommandLine(["migrate"], COMMANDS)).toEqual({ ok: true, name: "migrate", json: false, data: null, values: [] });
    expect(parseCommandLine(["send", "/out"], WITH_ARGUMENT)).toEqual({ ok: true, name: "send", json: false, data: null, values: ["/out"] });
  });

  it("REQ-059/S-2/AC-2 an unknown, missing, repeated or extra part is USAGE, which keeps the wish for JSON", () => {
    const refused: readonly (readonly string[])[] = [
      [],
      ["frobnicate"],
      ["migrate", "--force"],
      ["migrate", "--data"],
      ["--json", "--json", "migrate"],
      ["migrate", "--data", "/d", "--data", "/e"],
      ["migrate", "extra"],
      ["send"],
      ["send", "/out", "extra"],
    ];
    for (const argv of refused) {
      const result = parseCommandLine(argv, WITH_ARGUMENT);
      expect(result.ok ? "accepted" : result.problem.code, argv.join(" ")).toBe("USAGE");
    }
    expect(parseCommandLine(["frobnicate"], COMMANDS)).toMatchObject({ ok: false, json: false });
    expect(parseCommandLine(["--json", "frobnicate"], COMMANDS)).toMatchObject({ ok: false, json: true });
  });
});
