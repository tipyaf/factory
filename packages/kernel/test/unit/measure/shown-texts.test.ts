import { describe, expect, it } from "vitest";
import { parseRunOutput } from "../../../src/measure/claude-code-output.ts";
import { withShownTexts } from "../../../src/measure/shown-texts.ts";
import { GITHUB_SECRET } from "../../support/fake-secrets.ts";
import { sessionLog } from "../../support/review-file.ts";

const RULES = { known: [], allowed: new Set<string>() };
const HIDDEN = "[not shown: it holds a secret]";

const write = (output: string, answer?: "refused", name = "Write") => ({ command: { name, input: { file_path: "/work/.fx/verdict.yaml", content: "format: 1" } }, output, ...(answer === undefined ? {} : { answer }) });
const grep = { command: "grep -c absent docs/a.md", output: "Exit code 1", answer: "refused" } as const;

function failedCall(calls: Parameters<typeof sessionLog>[0]): unknown {
  return withShownTexts(parseRunOutput(sessionLog(calls)), RULES).failedCall;
}

describe("REQ-025/S-2 the reason of a failed run", () => {
  const reason = (result: string): unknown => withShownTexts(parseRunOutput(JSON.stringify({ type: "result", is_error: true, terminal_reason: "max_turns", result })), RULES).reason;

  it("REQ-025/S-2/AC-6 holds nothing of a text with a secret, whole, split or across the cut", () => {
    const [start, end] = [GITHUB_SECRET.slice(0, 20), GITHUB_SECRET.slice(20)];
    const held = [GITHUB_SECRET, `a ${start}\u001b[0m${end}`, `a ${start}\u200b${end}`, `a ${start}\n${end}`, `${"x ".repeat(145)}${GITHUB_SECRET}`, `${"x ".repeat(400)}${GITHUB_SECRET}`];
    for (const text of held) expect(reason(text), JSON.stringify(text)).toEqual({ code: "max_turns", message: HIDDEN });
  });

  it("REQ-025/S-2/AC-6 is one short line without a private path, and keeps a slash command", () => {
    expect(reason(`  see /Users/jane.doe/Dev/app/docs/a.md\n\u001b[31mthen\u001b[0m run /login (Europe/Paris) ${"y".repeat(400)}`)).toEqual({ code: "max_turns", message: `see a.md then run /login (Europe/Paris) ${"y".repeat(400)}`.slice(0, 300) });
  });

  it("REQ-025/S-2/AC-6 is null for a success", () => {
    expect(withShownTexts(parseRunOutput(sessionLog([])), RULES).reason).toBeNull();
  });
});

describe("REQ-028/S-2 the last call that failed in a run", () => {
  it("REQ-028/S-2/AC-4 is the refused write, although another call of its message succeeded and a search failed after it", () => {
    const refused = write("<tool_use_error>File has not been read yet.\n  Read it first.</tool_use_error>", "refused");
    expect(failedCall([[{ command: "cat request.md", output: "text" }, refused], grep])).toEqual({ tool: "Write", reason: "File has not been read yet. Read it first." });
    expect(failedCall([write("File created")])).toBeUndefined();
  });

  it("REQ-028/S-2/AC-4 gives the reason of a write on one short line, without a private path", () => {
    const reason = (output: string): unknown => (failedCall([write(output, "refused")]) as { reason: string }).reason;
    expect(reason("EPERM: open '/Users/jane.doe/Dev/app/.fx/verdict.yaml' in /Users/jane.doe, see docs/a.md and https://example.com/help")).toBe("EPERM: open 'verdict.yaml' in <path>, see docs/a.md and https://example.com/help");
    expect(reason("cwd ~/Dev/-Users-jane-Dev-app")).toBe("cwd <path>");
    expect(reason("x".repeat(500))).toBe("x".repeat(300));
    expect(reason("\u001b[31mdenied\u001b[0m\u0007")).toBe("denied");
  });

  it("REQ-028/S-2/AC-4 shows no output of a command, and nothing of a reason that holds a secret", () => {
    expect(failedCall([{ command: "env", output: `Exit code 1\n${GITHUB_SECRET}`, answer: "refused" }])).toEqual({ tool: "Bash" });
    const [start, end] = [GITHUB_SECRET.slice(0, 20), GITHUB_SECRET.slice(20)];
    const held = {
      whole: `String to replace not found in file.\nString: ${GITHUB_SECRET}`,
      "split by an escape sequence": `denied ${start}\u001b[0m${end}`,
      "split by a control character": `denied ${start}\u0000${end}`,
      "split by a line break": `denied ${start}\r\n${end}`,
      "split by a character without width": `denied ${start}\u200b${end}`,
      "across the 300th character": `${"x ".repeat(145)}${GITHUB_SECRET}`,
    };
    for (const [name, output] of Object.entries(held)) expect(failedCall([write(output, "refused", "Edit")]), name).toEqual({ tool: "Edit", reason: HIDDEN });
  });
});
