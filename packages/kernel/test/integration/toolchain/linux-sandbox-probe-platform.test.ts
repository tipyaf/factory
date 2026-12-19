import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { platformProblems, readMacosList } from "../../../../../scripts/test-platform.ts";
import { disabledTestLines } from "../../../src/check/test-rules.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PROBE_TEST = "packages/kernel/test/integration/host/linux-sandbox-probe.test.ts";
const disabledTestLinesAt = disabledTestLines as unknown as (text: string, path?: string) => number[];

describe("REQ-045/S-1 the host probe test runs in CI's Linux job", () => {
  it("REQ-045/S-1/AC-3 the probe test splits per platform in runIf blocks, so the platform guard keeps it off the macOS list", () => {
    const list = readMacosList(repoRoot);
    const text = readFileSync(join(repoRoot, PROBE_TEST), "utf8");
    expect(list).not.toContain(PROBE_TEST);
    expect(text).toContain('describe.runIf(process.platform === "darwin")(');
    expect(text).toContain('describe.runIf(process.platform === "linux")(');
    expect(platformProblems([PROBE_TEST], list, () => text)).toEqual([]);
    expect(disabledTestLinesAt(text, PROBE_TEST)).toEqual([]);
  });
});
