import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { sessionLog } from "../../support/review-file.ts";

const write = (output: string, answer?: "refused") => ({ command: { name: "Write", input: { file_path: "/work/.fx/verdict.yaml", content: "format: 1" } }, output, ...(answer === undefined ? {} : { answer }) });
const grep = { command: "grep -c absent docs/a.md", output: "Exit code 1", answer: "refused" } as const;

const failedCall = (calls: Parameters<typeof sessionLog>[0]): unknown => parseRunOutput(sessionLog(calls)).failedCall;

describe("REQ-028/S-2 the last call that failed in a run", () => {
  it("REQ-028/S-2/AC-4 is the refused write, although another call of its message succeeded and a search failed after it", () => {
    const refused = write("<tool_use_error>File has not been read yet.\n  Read it first.</tool_use_error>", "refused");
    expect(failedCall([[{ command: "cat request.md", output: "text" }, refused], grep])).toEqual({ tool: "Write", reason: "File has not been read yet. Read it first." });
    expect(failedCall([write("File created"), grep])).toEqual({ tool: "Bash", reason: "Exit code 1" });
    expect(failedCall([write("File created")])).toBeUndefined();
  });

  it("REQ-028/S-2/AC-4 gives its reason on one short line, without a private path", () => {
    const reason = (output: string): unknown => (failedCall([write(output, "refused")]) as { reason: string }).reason;
    expect(reason("EPERM: open '/Users/jane.doe/Dev/app/.fx/verdict.yaml' in /Users/jane.doe, see docs/a.md and https://example.com/help")).toBe("EPERM: open 'verdict.yaml' in <path>, see docs/a.md and https://example.com/help");
    expect(reason("cwd ~/Dev/-Users-jane-Dev-app")).toBe("cwd <path>");
    expect(reason("x".repeat(500))).toBe("x".repeat(300));
  });
});
