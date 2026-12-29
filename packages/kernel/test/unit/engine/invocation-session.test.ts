import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";
import { VERDICT_KEY_FORMAT } from "../../../src/gate/verdict-key.ts";

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

describe("REQ-080/S-3 an agent run keeps no engine session", () => {
  it("REQ-080/S-3/AC-1 every call holds -p and --no-session-persistence once each", () => {
    const inputs: { name: string; input: InvocationInput }[] = [
      { name: "no option", input: BASE },
      { name: "a model", input: { ...BASE, model: "claude-sonnet-5-5" } },
      { name: "an effort", input: { ...BASE, effort: "medium" } },
      { name: "a stop hook", input: { ...BASE, stopHook: "'node' 'main.ts' 'red-check'" } },
      { name: "every option", input: { ...BASE, model: "claude-sonnet-5-5", effort: "medium", stopHook: "'node' 'main.ts' 'red-check'" } },
    ];
    for (const { name, input } of inputs) {
      const { args } = buildInvocation(input);
      expect(args.filter((arg) => arg === "-p"), name).toHaveLength(1);
      expect(args.filter((arg) => arg === "--no-session-persistence"), name).toHaveLength(1);
    }
  });

  it("REQ-080/S-3/AC-1 the verdict key format is 2, so a verdict stored before is not reused", () => {
    expect(VERDICT_KEY_FORMAT).toBe(2);
  });
});
