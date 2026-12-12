import { describe, expect, it } from "vitest";
import { readComponentPaths, readProjectComponents, readProjectLevel } from "../../../src/spec/project.ts";

describe("REQ-019/S-4 project readers", () => {
  it("REQ-019/S-4/AC-1 only a mapping with a non-empty text path gives a path", () => {
    const text = [
      "components:",
      "  a: { path: packages/a }",
      '  b: { path: "" }',
      "  c: { path: 3 }",
      "  d: text",
      "  e: {}",
      "",
    ].join("\n");
    expect(readComponentPaths(text)).toEqual(["packages/a"]);
  });

  it("REQ-019/S-4/AC-1 a broken file, a top that is not a mapping or components that are not a mapping give no path", () => {
    const texts = ["components:\n  a: { path: packages/a }\nbad: [\n", "- a\n", "text\n", "", "components: text\n"];
    for (const text of texts) {
      expect(readComponentPaths(text), JSON.stringify(text)).toEqual([]);
    }
  });

  it("REQ-019/S-4/AC-2 a component key that is not a scalar is skipped", () => {
    const text = "components:\n  ? [a, b]\n  : {}\n  kernel: {}\n";
    expect(readProjectComponents(text)).toEqual({ ids: ["kernel"], problems: [] });
  });

  it("REQ-019/S-4/AC-3 a level next to a syntax error or a partial match is not read", () => {
    const texts = [
      "project:\n  autonomy_level: L2\nbad: [\n",
      "project:\n  autonomy_level: L2x\n",
      "project:\n  autonomy_level: xL2\n",
    ];
    for (const text of texts) {
      expect(readProjectLevel(text), text).toBeUndefined();
    }
  });
});
