import { describe, expect, it } from "vitest";
import { buildInvocation, type InvocationInput } from "../../../src/engine/claude-code.ts";

const PROMPT = "Write the tests of the story.";
const BASE: InvocationInput = { bin: "claude", playbook: "You write tests.", prompt: PROMPT, workdir: "/w", writablePaths: ["packages/kernel/test/**"], readOnlyPaths: [], readablePaths: [], tempDir: "/t", root: "/r", hiddenPaths: [] };

describe("REQ-023/S-2 the invocation names its tools", () => {
  it("REQ-023/S-2/AC-1 holds --tools=Bash,Read,Write,Edit exactly once, as one argument", () => {
    const { args } = buildInvocation({ ...BASE, model: "claude-sonnet-5-5", effort: "medium" });
    expect(args.filter((arg) => arg === "--tools=Bash,Read,Write,Edit")).toHaveLength(1);
    expect(args).not.toContain("--tools");
  });

  it("REQ-023/S-2/AC-1 the prompt stays on stdin and out of the arguments", () => {
    const invocation = buildInvocation({ ...BASE, model: "claude-sonnet-5-5", effort: "medium" });
    expect(invocation.stdin).toBe(PROMPT);
    expect(invocation.args.filter((arg) => arg.includes(PROMPT))).toEqual([]);
    expect(invocation.args.filter((arg) => arg.startsWith("--tools"))).toEqual(["--tools=Bash,Read,Write,Edit"]);
  });
});
