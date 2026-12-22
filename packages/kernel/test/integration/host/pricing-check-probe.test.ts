import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PAST_TABLE, writeAll } from "../../support/model-tables.ts";
import { repoRoot, run as runCommand, type RunResult } from "../../support/temp-workspace.ts";

/**
 * REQ-052/S-2/AC-6, written by a person outside the loop's sandbox (orchestrator ruling 2026-12-22): the probe's fake
 * Messages server listens on 127.0.0.1, which the story sandbox forbids. The assertions are the test author's own.
 */

const SCRIPT = join(repoRoot, "scripts", "pricing-check.ts");
const FLOW = "{ input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 }";

/** A table of a past month with a comment at the top, between two rows and after a row. */
const COMMENTED = [
  "# Source: a table made by a test.",
  "format: 1",
  "models:",
  `  claude-opus-5-6: ${FLOW}`,
  "  # The older one stays.",
  `  claude-opus-5-5: ${FLOW} # still used`,
  `  claude-haiku-4-5: ${FLOW}`,
  "",
].join("\n");

const PRICES = "$4 / MTok | $5 / MTok | $8 / MTok | $0.20 / MTok | $20 / MTok";
const NEW_PAGE = [
  "# Pricing",
  "",
  "## Model pricing",
  "",
  "| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |",
  "| --- | --- | --- | --- | --- | --- |",
  ...["Claude Opus 5.7", "Claude Opus 5.6", "Claude Opus 5.5", "Claude Haiku 4.5"].map((name) => `| ${name} | ${PRICES} |`),
  "",
].join("\n");

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pricing-check-")));
  dirs.push(dir);
  return dir;
}

/** A folder holding the commented table of a past month and `files`. */
async function tableRoot(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = tempDir();
  await writeAll(root, { [PAST_TABLE]: COMMENTED, ...files });
  return root;
}

function script(root: string, args: readonly string[], env: Readonly<Record<string, string>> = {}): Promise<RunResult> {
  return runCommand("node", [SCRIPT, ...args], root, { FX_CLAUDE_BIN: join(root, "no-such-claude"), ...env });
}

describe("the probe of a new model", () => {
  const PIN = (JSON.parse(readFileSync(join(repoRoot, "packages", "kernel", "package.json"), "utf8")) as { fx: { claudeCodeVersion: string } }).fx
    .claudeCodeVersion;
  const OTHER = "9.9.9";
  const MODEL = "claude-opus-5-7";
  /** The caller's own values: none may reach the binary. */
  const CALLER = {
    ANTHROPIC_API_KEY: "caller-api-key",
    ANTHROPIC_AUTH_TOKEN: "caller-auth-token",
    CLAUDE_CODE_OAUTH_TOKEN: "caller-oauth-token",
    ANTHROPIC_CUSTOM_HEADERS: "x-caller: caller-header",
    AWS_SECRET_ACCESS_KEY: "caller-aws-secret",
    HTTPS_PROXY: "http://caller-proxy.invalid:3128",
    CLAUDE_CONFIG_DIR: "/caller-config-dir",
  };
  const ENV_NAMES = [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
    "CLAUDE_CONFIG_DIR",
    "HOME",
    "PATH",
  ];

  interface Recorded {
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
    readonly cwd: string;
    readonly stdin: string;
    /** The status of the fake Messages server, for a probe. */
    readonly status?: number;
  }

  /** A fake binary, in a folder whose name a shell would split; it adds each call to `log`. */
  function fakeBinary(version: string, stderr: string): { bin: string; log: string } {
    const dir = join(tempDir(), "fake bin");
    mkdirSync(dir);
    const bin = join(dir, "claude.cjs");
    const log = join(dir, "calls.jsonl");
    const text = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
const call = { args, env: { ...process.env }, cwd: process.cwd(), stdin: "" };
const record = () => fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(call) + "\\n");
async function main() {
  if (args.includes("--version")) {
    record();
    process.stdout.write(${JSON.stringify(`${version} (Claude Code)\n`)});
    return;
  }
  call.stdin = fs.readFileSync(0, "utf8");
  const body = JSON.stringify({ model: ${JSON.stringify(MODEL)}, max_tokens: 1, messages: [{ role: "user", content: "hi" }] });
  const headers = { "content-type": "application/json", "x-api-key": process.env.ANTHROPIC_API_KEY };
  call.status = await fetch(process.env.ANTHROPIC_BASE_URL + "/v1/messages", { method: "POST", headers, body }).then((reply) => reply.status, () => 0);
  record();
  process.stderr.write(${JSON.stringify(stderr)});
}
main();
`;
    writeFileSync(bin, text);
    chmodSync(bin, 0o755);
    return { bin, log };
  }

  function recorded(log: string): Recorded[] {
    if (!existsSync(log)) return [];
    return readFileSync(log, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line) as Recorded);
  }

  /** Runs the script on a page with one new model; the folder holds a decoy pin that must not be read. */
  async function probe(version: string, stderr = ""): Promise<{ line: string; calls: Recorded[]; root: string }> {
    const root = await tableRoot({
      "new.md": NEW_PAGE,
      "packages/kernel/package.json": JSON.stringify({ fx: { claudeCodeVersion: OTHER } }),
    });
    const { bin, log } = fakeBinary(version, stderr);
    const result = await script(root, ["--page", "new.md"], { ...CALLER, FX_CLAUDE_BIN: bin });
    expect(result.code, result.stderr).toBe(1);
    const lines = result.stdout.split("\n").filter((line) => line.startsWith("PROBE "));
    expect(lines).toHaveLength(1);
    return { line: lines[0] ?? "", calls: recorded(log), root };
  }

  function expectClean(calls: readonly Recorded[], root: string): void {
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      const names = Object.keys(call.env).filter((name) => !name.startsWith("__CF"));
      expect(names.sort()).toEqual(ENV_NAMES);
      const text = JSON.stringify(call);
      for (const value of Object.values(CALLER)) expect(text).not.toContain(value);
      expect(call.env["HOME"]).not.toBe(process.env["HOME"]);
      expect(call.env["PATH"]).toBe(process.env["PATH"]);
      expect(call.env["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC"]).toBe("1");
      expect(new URL(call.env["ANTHROPIC_BASE_URL"] ?? "").hostname).toBe("127.0.0.1");
      expect(call.cwd).not.toBe(root);
    }
  }

  it("REQ-052/S-2/AC-6 says whether the pinned binary knows the model, from a probe with exact arguments and a prompt on stdin", async () => {
    const unknown = await probe(PIN, `warning [claude-code:unrecognized_model] ${MODEL}\n`);
    expect(unknown.line).toBe(`PROBE ${MODEL}: does not know`);
    const known = await probe(PIN);
    expect(known.line).toBe(`PROBE ${MODEL}: knows`);
    for (const { calls } of [unknown, known]) {
      expect(calls.map((call) => call.args)).toEqual([
        ["--version"],
        ["-p", "--model", MODEL, "--setting-sources", "", "--strict-mcp-config", "--tools", ""],
      ]);
      expect(calls[1]?.stdin.trim()).not.toBe("");
      expect(calls[1]?.status).toBe(200);
    }
  });

  it("REQ-052/S-2/AC-6 does not trust a binary of another version than the pin", async () => {
    const { line } = await probe(OTHER);
    expect(line.startsWith(`PROBE ${MODEL}: not checked: `)).toBe(true);
    expect(line).toContain(OTHER);
    expect(line).toContain(PIN);
  });

  it("REQ-052/S-2/AC-6 gives no call of the binary a credential or setting of the caller", async () => {
    for (const [version, stderr] of [[PIN, "[claude-code:unrecognized_model]\n"], [PIN, ""], [OTHER, ""]] as const) {
      const { calls, root } = await probe(version, stderr);
      expectClean(calls, root);
    }
  });
});
