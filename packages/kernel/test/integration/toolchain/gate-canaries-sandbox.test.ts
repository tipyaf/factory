import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot, run } from "../../support/temp-workspace.ts";

describe("REQ-038 the gate canary harness and the missing sandbox", () => {
  it("REQ-038/S-2 never skips a gate canary on macOS: ENGINE_SANDBOX_UNAVAILABLE is a failure there", async () => {
    // The text of this file holds a sign of `platform_tests`: it only runs on macOS, where a missing sandbox is a real failure.
    expect(process.platform).toBe("darwin");
    const tmp = await mkdtemp(join(tmpdir(), "fx-canary-test-"));
    try {
      const stub = join(tmp, "stub-kernel.mjs");
      await writeFile(
        stub,
        'process.stdout.write(JSON.stringify({ problems: [{ code: "ENGINE_SANDBOX_UNAVAILABLE", message: "x" }] }) + "\\n");\nprocess.exitCode = 2;\n',
      );

      const result = await run("node", ["scripts/gate-canaries.ts"], repoRoot, { FX_CANARY_KERNEL: stub });

      expect(result.stdout).not.toContain("skip  ");
      expect(result.stdout).toContain("FAIL  gate specs: spec-good (exit 2, expected 0)");
      expect(result.stdout).toContain("FAIL  gate build: build-bad-no-specs (exit 2, expected 1)");
      expect(result.code).toBe(1);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("REQ-038/S-2 the macOS workflow runs the harness once, in `pnpm test:macos`, so the gate canaries the Linux job skips can still run by hand", async () => {
    const workflow = parse(await readFile(join(repoRoot, ".github", "workflows", "macos.yml"), "utf8")) as {
      jobs: Record<string, { steps: { run?: string }[] }>;
    };
    const commands = (workflow.jobs["macos"]?.steps ?? []).map((step) => step.run?.trim());
    const { scripts } = JSON.parse(await readFile(join(repoRoot, "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(scripts["test:macos"]).toMatch(/^node scripts\/gate-canaries\.ts && /);
    expect(commands.filter((command) => command === "pnpm test:macos" || command?.includes("gate-canaries") === true)).toEqual(["pnpm test:macos"]);
  });
});
