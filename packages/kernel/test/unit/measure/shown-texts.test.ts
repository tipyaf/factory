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

  it("REQ-025/S-2/AC-6 joins a token that a wrapped line or a character without a form splits", () => {
    const [start, end] = [GITHUB_SECRET.slice(0, 20), GITHUB_SECRET.slice(20)];
    const splits = [" ", "\n    ", "\r\n\t", "\n\u2502 ", " \u2502\n\u2502 ", " |\n| ", "\n> ", "\u2028", "\ufe0f", "\u034f", "\u3164", "\u2800"];
    for (const split of splits) expect(reason(`denied ${start}${split}${end}`), JSON.stringify(split)).toEqual({ code: "max_turns", message: HIDDEN });
    // A private key is known by its header, whatever frames its lines.
    const label = ["OPENSSH", "PRIVATE", "KEY-----"].join(" ");
    const key = [`-----BEGIN ${label}`, "b3BlbnNzaC1rZXktdjEAAAAABG5vbmU", `-----END ${label}`];
    for (const frame of ["", "> ", "| ", "\u2502 ", "    "]) expect(reason(key.map((line) => frame + line).join("\n")), JSON.stringify(frame)).toEqual({ code: "max_turns", message: HIDDEN });
    expect(reason(key.join("\n").replace("BEGIN ", "BEGIN \ufe0f"))).toEqual({ code: "max_turns", message: HIDDEN });
    const sentence = "The run stopped after 40 turns: npm_config_cache is not set, see docs/a.md | 3 files \u2014 na\u00efve caf\u00e9.";
    expect(reason(sentence)).toEqual({ code: "max_turns", message: sentence });
  });

  it("REQ-025/S-2/AC-6 hides the address of a database with a password, also on two lines, and shows one without", () => {
    const address = ["postgres:", "//app:invented-pass"].join("");
    for (const split of ["", "\n    ", " |\n| ", "\u200b"]) expect(reason(`fail ${address}${split}word@db.example/x`), JSON.stringify(split)).toEqual({ code: "max_turns", message: HIDDEN });
    for (const text of ["connect ECONNREFUSED postgres://localhost:5432 while loading the package @factory/core", "redis://localhost:6379 did not answer, so the tests of @factory/kernel never ran."]) {
      expect(reason(text), text).toEqual({ code: "max_turns", message: text });
    }
  });

  it("REQ-025/S-2/AC-6 takes a time that grows with the length of the text", () => {
    const started = performance.now();
    for (const unit of ["|", "> ", "|\n", "/", "/a", "'/a/", "~", "-I/", "}", "-----BEGIN "]) reason(unit.repeat(100_000 / unit.length));
    // The end of a line: a pattern for it tries again from each bar.
    reason(`a ${"|".repeat(100_000)} b`);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("REQ-025/S-2/AC-6 shows no folder of an absolute path, whatever comes before it and however the home folder is written", () => {
    const [mac, linux] = ["/Users/jane.doe/Dev/app", "/home/jane.doe"];
    const hidden: Record<string, string> = {
      [`open ${linux}/app/a.md`]: "open a.md",
      [`cwd:${mac}/docs/a.md`]: "cwd:a.md",
      [`at file://${mac}/x.mjs:3:1`]: "at file:x.mjs:3:1",
      [`(${mac}/x.ts:3:1)`]: "(x.ts:3:1)",
      [`PATH=/usr/local/bin:${linux}/bin`]: "PATH=<path>",
      [`dev@host:${linux}/app`]: "dev@host:<path>",
      [`cc -I${linux}/include -isystem${mac}/x --root=${mac}`]: "cc -I<path> -isystem<path> --root=<path>",
      [`-${linux}/a _${mac}_`]: "-<path> _<path>",
      "in ~jane.doe/Dev/app, or ~jane.doe.": "in <path>, or <path>.",
      "in /srv/people/jane.doe now": "in <path> now",
      "in /private/tmp/-Users-jane-Dev-app and -Users-jane-Dev-app": "in <path> and <path>",
      "open '/Users/Jane Doe/my app/a.md' or \"/Users/Jane Doe/notes b.md\"": "open 'a.md' or \"<path>\"",
      "cd /Users/x/Application\\ Support/jane": "cd <path>",
      [`**${mac}/a.md** and -d @${linux}/x.json and \${ROOT}${mac}`]: "**<path> and -d @x.json and ${ROOT}<path>",
      [`see http://localhost:3000/@fs${mac}/x.ts`]: "see http://localhost:3000/@fs/<path>",
    };
    for (const [text, shown] of Object.entries(hidden)) expect(reason(text), text).toEqual({ code: "max_turns", message: shown });
    for (const text of ["see https://example.com/help/me.html, docs/a/b.md, ./x/y and ../x/y", "run /login or `/clear`", "Europe/Paris, and/or, HEAD~1, ~5 minutes", "</tool_use_error>", "no match for packages/*/test/unit/new.test.ts", "@/components/button.tsx, ${HOME}/app/a.md and app/[id]/(shop)/edit/page.tsx"]) {
      expect(reason(text), text).toEqual({ code: "max_turns", message: text });
    }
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
