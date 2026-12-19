import { describe, expect, it } from "vitest";
import { isHostTest } from "../../../src/story/host-tests.ts";

describe("REQ-047/S-1 a host test path holds no .. segment", () => {
  it("REQ-047/S-1/AC-4 a path with a .. segment is not a host test", () => {
    const paths = [
      "packages/kernel/test/integration/host/../unit/math.test.ts",
      "packages/kernel/test/integration/host/x/../a.test.ts",
      "packages/kernel/test/integration/host/a.test.ts",
    ];
    expect(paths.map((path) => [path, isHostTest(path, "packages/kernel")])).toEqual([
      ["packages/kernel/test/integration/host/../unit/math.test.ts", false],
      ["packages/kernel/test/integration/host/x/../a.test.ts", false],
      ["packages/kernel/test/integration/host/a.test.ts", true],
    ]);
  });
});
