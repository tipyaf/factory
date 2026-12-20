import { spawn } from "node:child_process";
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const ESLINT_BIN = join(repoRoot, "node_modules", ".bin", "eslint");
const HOST_TEST = "packages/kernel/test/integration/host/loop-host-tests.test.ts";
const AGENT_TEST = "packages/kernel/test/unit/story/host-tests.test.ts";
const OUTSIDE = "packages/kernel/test/integration/story/land.test.ts";
const HOST_TEXTS = [
  "export const value = 1;",
  "export default 1;",
  'export * from "./other.ts";',
  "declare global { interface Window { probe: 1 } }",
  "namespace Probe { const inner = 1; }",
];
const IMPORT_TEXTS = ['import { value } from "../host/person-helper.ts";', 'import { value } from "./host/person-helper.ts";'];

interface LintMessage {
  readonly ruleId: string | null;
}

/** Lints `text` as the existing file `filename` with the repository's eslint from the repository root; returns the rule of each message. */
function lintStdin(text: string, filename: string): Promise<(string | null)[]> {
  return new Promise((resolve, reject) => {
    const child = spawn(ESLINT_BIN, ["--stdin", "--stdin-filename", filename, "-f", "json"], { cwd: repoRoot });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", () => {
      try {
        const [result] = JSON.parse(stdout) as { messages: LintMessage[] }[];
        resolve((result?.messages ?? []).map((message) => message.ruleId));
      } catch {
        reject(new Error(`eslint gave no JSON: ${stdout}${stderr}`));
      }
    });
    child.stdin.end(text);
  });
}

/** The selectors of the `no-restricted-syntax` options that apply to `path`. */
async function restrictedSelectors(eslint: ESLint, path: string): Promise<string[]> {
  const config = (await eslint.calculateConfigForFile(path)) as { rules?: Record<string, unknown> } | undefined;
  const setting = config?.rules?.["no-restricted-syntax"];
  if (!Array.isArray(setting)) return [];
  return setting
    .slice(1)
    .map((option: unknown) => (typeof option === "string" ? option : String((option as { selector?: unknown }).selector)))
    .flatMap((selector) => selector.split(",").map((part) => part.trim()));
}

describe("REQ-049/S-1 lint of the host folder", () => {
  it("REQ-049/S-1/AC-5 an export, a declare global or a namespace in a host test is refused, and allowed in an agent test", async () => {
    const host = await Promise.all(HOST_TEXTS.map((text) => lintStdin(text, HOST_TEST)));
    const agent = await Promise.all(HOST_TEXTS.map((text) => lintStdin(text, AGENT_TEST)));
    host.forEach((rules, index) => {
      expect(rules, HOST_TEXTS[index]).toContain("no-restricted-syntax");
    });
    agent.forEach((rules, index) => {
      expect(rules, HOST_TEXTS[index]).not.toContain("no-restricted-syntax");
    });
  }, 300_000);

  it("REQ-049/S-1/AC-5 an import of a host file from outside the host folder is refused, and allowed inside it", async () => {
    const outside = await Promise.all(IMPORT_TEXTS.map((text) => lintStdin(text, OUTSIDE)));
    outside.forEach((rules, index) => {
      expect(rules, IMPORT_TEXTS[index]).toContain("no-restricted-imports");
    });
    expect(await lintStdin(IMPORT_TEXTS[0] ?? "", HOST_TEST)).not.toContain("no-restricted-imports");
  }, 300_000);

  it("REQ-049/S-1/AC-5 a triple-slash reference in a host file is refused, and allowed in an agent test", async () => {
    const text = '/// <reference lib="dom" />\nconst value = 1;\n';
    expect(await lintStdin(text, HOST_TEST)).toContain("@typescript-eslint/triple-slash-reference");
    expect(await lintStdin(text, AGENT_TEST)).not.toContain("@typescript-eslint/triple-slash-reference");
  }, 300_000);

  it("REQ-049/S-1/AC-5 host helpers and fixtures get the module selector and are linted, host tests also get the export selectors", async () => {
    const eslint = new ESLint({ cwd: repoRoot });
    for (const path of ["packages/kernel/test/integration/host/person-helper.ts", "packages/kernel/test/integration/host/fixtures/data.ts"]) {
      const selectors = await restrictedSelectors(eslint, path);
      expect(selectors, path).toContain("TSModuleDeclaration");
      expect(selectors, path).not.toContain("ExportNamedDeclaration");
    }
    const testSelectors = await restrictedSelectors(eslint, "packages/kernel/test/integration/host/probe.test.ts");
    expect(testSelectors).toContain("TSModuleDeclaration");
    expect(testSelectors).toContain("ExportNamedDeclaration");
    expect(await eslint.isPathIgnored("packages/kernel/test/integration/host/fixtures/data.ts")).toBe(false);
    expect(await eslint.isPathIgnored("packages/kernel/test/fixtures/data.ts")).toBe(true);
  }, 300_000);
});
