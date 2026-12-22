import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";
import { shellWords } from "../../support/shell-words.ts";

/** A root that `sh` would split, expand and cut if the hook did not quote it. */
const ROOT = "/r oot/it's $(touch pwned); `id` & x";
const TARGET = "REQ-010/S-1";
const MAIN = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));

const BASE: InvocationInput = {
  bin: "claude",
  playbook: "You write tests.",
  prompt: "Write the tests.",
  workdir: "/w",
  writablePaths: ["packages/kernel/test/**"],
  readOnlyPaths: [],
  readablePaths: [],
  tempDir: "/t",
  root: ROOT,
  hiddenPaths: [],
};

interface HookEntry {
  readonly type?: unknown;
  readonly command?: unknown;
  readonly timeout?: unknown;
}

interface Settings {
  readonly hooks?: Readonly<Record<string, readonly { readonly hooks?: readonly HookEntry[] }[]>>;
}

function settingsOf(args: readonly string[]): Settings {
  return JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}") as Settings;
}

/** The hook command line the kernel runs for the red run of `TARGET`: every word quoted for `sh`. */
function hookLine(): string {
  return [process.execPath, MAIN, "red-check", TARGET, "--root", ROOT, "--stop-hook"].map((word) => `'${word.replace(/'/g, `'\\''`)}'`).join(" ");
}

describe("REQ-050/S-1 the Stop hook of the red run in the invocation", () => {
  it("REQ-050/S-1/AC-4 the settings with a stop hook hold one quoted Stop command with timeout 300, and without it no hooks key", () => {
    // The names of the hook options are the build's (S-1 Notes): both spellings are given, the one it does not read is ignored.
    const withHook = { ...BASE, stopCheck: { target: TARGET }, stopHook: hookLine() } as unknown as InvocationInput;
    const settings = settingsOf(buildInvocation(withHook).args);
    expect(Object.keys(settings.hooks ?? {})).toEqual(["Stop"]);
    const entries = (settings.hooks?.["Stop"] ?? []).flatMap((group) => group.hooks ?? []);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(entry?.type).toBe("command");
    expect(entry?.timeout).toBe(300);
    expect(typeof entry?.command).toBe("string");
    expect(shellWords(String(entry?.command))).toEqual([process.execPath, MAIN, "red-check", TARGET, "--root", ROOT, "--stop-hook"]);
    expect(settingsOf(buildInvocation(BASE).args)).not.toHaveProperty("hooks");
  });
});
