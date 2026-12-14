import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";

const BASE: InvocationInput = { bin: "claude", playbook: "You write code.", prompt: "Make it pass.", workdir: "/w", writablePaths: [], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

function after(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index < 0 ? undefined : args[index + 1];
}

describe("REQ-006/S-3 model and effort flags", () => {
  it("REQ-006/S-3/AC-3 adds --model and --effort when they are set", () => {
    const { args } = buildInvocation({ ...BASE, model: "claude-sonnet-5-5", effort: "medium" });
    expect(after(args, "--model")).toBe("claude-sonnet-5-5");
    expect(after(args, "--effort")).toBe("medium");
  });

  it("REQ-006/S-3/AC-3 adds neither flag when they are not set", () => {
    const { args } = buildInvocation(BASE);
    expect(args).not.toContain("--model");
    expect(args).not.toContain("--effort");
    const withModel = buildInvocation({ ...BASE, model: "claude-sonnet-5-5" }).args;
    expect(withModel).toContain("--model");
    expect(withModel).not.toContain("--effort");
  });
});
