import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import * as toolchainPins from "../../../src/check/toolchain-pins.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

interface ClaudePinProblem {
  readonly code: string;
  readonly message: string;
  readonly file?: string;
}

type ClaudePinResult = string | ClaudePinProblem | readonly ClaudePinProblem[];

const { claudePin } = toolchainPins as unknown as {
  readonly claudePin: (pins: unknown, platform: string, arch: string) => ClaudePinResult;
};

const SCRIPT = "scripts/check-toolchain-pins.ts";
const READ_FILES = ["package.json", "packages/kernel/package.json", "packages/spike/package.json", "pnpm-lock.yaml", "box/versions.env"] as const;
const OTHER_HASH = "0".repeat(64);

async function pinMap(): Promise<unknown> {
  const manifest = JSON.parse(await readFile(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeSha256: unknown } };
  return manifest.fx.claudeCodeSha256;
}

function problemsOf(result: ClaudePinResult): readonly ClaudePinProblem[] {
  if (typeof result === "string") return [];
  return "code" in result ? [result] : result;
}

describe("REQ-045/S-2 the Claude Code pin is one map, checked against the box", () => {
  it("REQ-045/S-2/AC-2 claudePin returns the hash of each known key and ENGINE_PIN_MISSING for win32-x64", async () => {
    const pins = await pinMap();
    for (const [platform, arch] of [
      ["darwin", "arm64"],
      ["linux", "x64"],
      ["linux", "arm64"],
    ] as const) {
      expect(claudePin(pins, platform, arch)).toMatch(/^[0-9a-f]{64}$/);
    }
    const win = problemsOf(claudePin(pins, "win32", "x64"));
    expect(win.map((item) => item.code)).toEqual(["ENGINE_PIN_MISSING"]);
    expect(win[0]?.message).toContain("win32-x64");
  });

  it("REQ-045/S-2/AC-2 the check passes on the repository and fails on a copy whose CLAUDE_CODE_SHA256_X64 differs, naming linux-x64", async () => {
    const onRepo = await run("node", [SCRIPT], repoRoot);
    expect(onRepo.code).toBe(0);

    const dir = await mkdtemp(join(tmpdir(), "fx-claude-pin-"));
    try {
      for (const path of READ_FILES) {
        let text = await readFile(join(repoRoot, path), "utf8");
        if (path === "box/versions.env") {
          expect(text).toMatch(/^CLAUDE_CODE_SHA256_X64=/m);
          text = text.replace(/^CLAUDE_CODE_SHA256_X64=.*$/m, `CLAUDE_CODE_SHA256_X64=${OTHER_HASH}`);
        }
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), text);
      }
      const onCopy = await run("node", [SCRIPT, dir], repoRoot);
      expect(onCopy.code).not.toBe(0);
      expect(onCopy.stdout + onCopy.stderr).toContain("TOOLCHAIN_PIN_MISMATCH");
      expect(onCopy.stdout + onCopy.stderr).toContain("linux-x64");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
