import { describe, expect, it } from "vitest";
import { hostFolder, isHostTest } from "../../../src/story/host-tests.ts";

describe("REQ-034/S-3 the host folder", () => {
  it("REQ-034/S-3/AC-2 drops the trailing slashes of the component path", () => {
    expect(["packages/kernel", "packages/kernel/", "packages/kernel///"].map(hostFolder)).toEqual([
      "packages/kernel/test/integration/host",
      "packages/kernel/test/integration/host",
      "packages/kernel/test/integration/host",
    ]);
  });

  it("REQ-034/S-3/AC-2 a path is a host test when its segments go below the host folder's", () => {
    const paths = [
      "packages/kernel/test/integration/host/a.test.ts",
      "./packages/kernel/test/integration/host/a.test.ts",
      "packages//kernel/test/./integration/host/x/a.test.ts",
      "packages/kernel/test/integration/host",
      "packages/kernel/test/integration/host/",
      "packages/kernel/test/integration/hosts/a.test.ts",
      "packages/kernel/test/integration/host.test.ts",
      "x/packages/kernel/test/integration/host/a.test.ts",
      "",
    ];
    expect(paths.map((path) => [path, isHostTest(path, "packages/kernel")])).toEqual([
      ["packages/kernel/test/integration/host/a.test.ts", true],
      ["./packages/kernel/test/integration/host/a.test.ts", true],
      ["packages//kernel/test/./integration/host/x/a.test.ts", true],
      ["packages/kernel/test/integration/host", false],
      ["packages/kernel/test/integration/host/", false],
      ["packages/kernel/test/integration/hosts/a.test.ts", false],
      ["packages/kernel/test/integration/host.test.ts", false],
      ["x/packages/kernel/test/integration/host/a.test.ts", false],
      ["", false],
    ]);
  });
});
