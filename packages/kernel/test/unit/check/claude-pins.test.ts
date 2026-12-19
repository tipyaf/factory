import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as pins from "../../../src/check/toolchain-pins.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

interface ClaudePinProblem {
  readonly code: string;
  readonly message: string;
  readonly file?: string | undefined;
}

const { checkClaudePins } = pins as unknown as {
  readonly checkClaudePins: (kernelManifest: string | undefined, versionsEnv: string | undefined) => readonly ClaudePinProblem[];
};

const K_FILE = "packages/kernel/package.json";
const V_FILE = "box/versions.env";
const K = readFileSync(join(repoRoot, K_FILE), "utf8");
const V = readFileSync(join(repoRoot, V_FILE), "utf8");
const TODAY = "5b113a7752119470f1da419cb0e608af3361cae25b614216b13022093958fb2a";
const NOT_A_MAP = "fx.claudeCodeSha256 is not a map of <platform>-<arch> to SHA-256";

type Manifest = Record<string, unknown> & { fx?: Record<string, unknown> & { claudeCodeSha256?: unknown } };

/** The repository's kernel manifest, edited by `edit`, as text. */
function editedK(edit: (manifest: Manifest) => void): string {
  const manifest = JSON.parse(K) as Manifest;
  edit(manifest);
  return JSON.stringify(manifest, null, 2);
}

function check(k: string | undefined, v: string | undefined): readonly ClaudePinProblem[] {
  return checkClaudePins(k, v).map((item) => ({ code: item.code, file: item.file, message: item.message }));
}

describe("REQ-045/S-2 the Claude check fails closed on incomplete inputs", () => {
  it("REQ-045/S-2/AC-3 the repository's manifest and versions.env agree", () => {
    expect(check(K, V)).toEqual([]);
  });

  it("REQ-045/S-2/AC-3 a missing, invalid or incomplete kernel manifest is ENGINE_PIN_MISSING", () => {
    const missing = (message: string): ClaudePinProblem[] => [{ code: "ENGINE_PIN_MISSING", file: K_FILE, message }];
    expect(check(undefined, V)).toEqual(missing("packages/kernel/package.json is missing"));
    expect(check("{", V)).toEqual(missing("packages/kernel/package.json is not valid JSON"));
    expect(check(editedK((manifest) => delete manifest.fx), V)).toEqual(missing(NOT_A_MAP));
    expect(
      check(
        editedK((manifest) => {
          if (manifest.fx !== undefined) manifest.fx.claudeCodeSha256 = TODAY;
        }),
        V,
      ),
    ).toEqual(missing(NOT_A_MAP));
    expect(
      check(
        editedK((manifest) => {
          delete (manifest.fx?.claudeCodeSha256 as Record<string, unknown>)["linux-x64"];
        }),
        V,
      ),
    ).toEqual(missing("fx.claudeCodeSha256 has no 64-hex SHA-256 for linux-x64"));
  });

  it("REQ-045/S-2/AC-3 a missing versions.env or a missing variable is TOOLCHAIN_PIN_MISMATCH", () => {
    const mismatch = (message: string): ClaudePinProblem[] => [{ code: "TOOLCHAIN_PIN_MISMATCH", file: V_FILE, message }];
    expect(check(K, undefined)).toEqual(mismatch("box/versions.env is missing"));
    const noArm = V.split("\n")
      .filter((line) => !line.startsWith("CLAUDE_CODE_SHA256_ARM64="))
      .join("\n");
    expect(check(K, noArm)).toEqual(mismatch("box/versions.env has no CLAUDE_CODE_SHA256_ARM64"));
  });

  it("REQ-045/S-2/AC-3 an export, readonly or declare line of versions.env is read as the shell applies it", () => {
    const other = "0".repeat(64);
    const differs: ClaudePinProblem[] = [
      {
        code: "TOOLCHAIN_PIN_MISMATCH",
        file: V_FILE,
        message: 'box/versions.env CLAUDE_CODE_SHA256_X64 differs from fx.claudeCodeSha256["linux-x64"]',
      },
    ];
    for (const prefix of ["export ", "readonly ", "declare ", "declare -x ", "declare -rx "]) {
      expect(check(K, `${V}${prefix}CLAUDE_CODE_SHA256_X64=${other}\n`), prefix).toEqual(differs);
    }
    const exportedOnly = V.split("\n")
      .map((line) => (line.startsWith("CLAUDE_CODE_SHA256_") ? `export ${line}` : line))
      .join("\n");
    expect(check(K, exportedOnly)).toEqual([]);
  });
});
