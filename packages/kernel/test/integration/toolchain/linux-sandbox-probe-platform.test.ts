import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { disabledTestLines } from "../../../src/check/test-rules.ts";
import { computedOn } from "../../support/mac-proof.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const PROBE_TEST = "packages/kernel/test/integration/host/linux-sandbox-probe.test.ts";
const disabledTestLinesAt = disabledTestLines as unknown as (text: string, path?: string) => number[];

describe("REQ-045/S-1 the host probe test runs in CI's Linux job", () => {
  it("REQ-045/S-1/AC-3 the probe test splits per platform in runIf blocks, so the computation does not say that it needs macOS", async () => {
    const { tests, problems } = await computedOn(repoRoot);
    const text = readFileSync(join(repoRoot, PROBE_TEST), "utf8");
    expect(tests.map(({ path }) => path)).not.toContain(PROBE_TEST);
    expect(text).toContain('describe.runIf(process.platform === "darwin")(');
    expect(text).toContain('describe.runIf(process.platform === "linux")(');
    expect(problems).toEqual([]);
    expect(disabledTestLinesAt(text, PROBE_TEST)).toEqual([]);
  });
});
