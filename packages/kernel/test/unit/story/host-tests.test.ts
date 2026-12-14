import { describe, expect, it } from "vitest";
import * as hostTests from "../../../src/story/host-tests.ts";

const { hostFolder, isHostTest } = hostTests as unknown as {
  readonly hostFolder: (componentPath: string) => string;
  readonly isHostTest: (path: string, componentPath: string) => boolean;
};

describe("REQ-026/S-7 the host folder", () => {
  it("REQ-026/S-7/AC-1 hostFolder is the component's test/integration/host, and isHostTest holds for a file inside it", () => {
    expect(hostFolder("packages/kernel")).toBe("packages/kernel/test/integration/host");
    expect(isHostTest("packages/kernel/test/integration/host/a.test.ts", "packages/kernel")).toBe(true);
    expect(isHostTest("packages/kernel/test/integration/host/story/b.test.ts", "packages/kernel")).toBe(true);
  });

  it("REQ-026/S-7/AC-1 isHostTest compares segment by segment: a look-alike folder, the parent folder or another component's host folder is not one", () => {
    expect(isHostTest("packages/kernel/test/integration/hostx/a.test.ts", "packages/kernel")).toBe(false);
    expect(isHostTest("packages/kernel/test/integration/a.test.ts", "packages/kernel")).toBe(false);
    expect(isHostTest("packages/spike/test/integration/host/a.test.ts", "packages/kernel")).toBe(false);
  });
});
