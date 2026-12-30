import { describe, expect, it } from "vitest";
import { shownDiff, unreadProblems } from "../../../src/story/shown-diff.ts";
import { sessionLog } from "../../support/review-file.ts";

type Calls = Parameters<typeof sessionLog>[0];

const IMPORT = 'import { describe, expect, it } from "vitest";';
const NEW = "packages/kernel/test/unit/new.test.ts";
const OLD = "packages/kernel/test/unit/old.test.ts";
const OWN = [IMPORT, ...Array.from({ length: 200 }, (_, index) => `const own${String(index)} = "only in the new file";`)];

function part(path: string, added: readonly string[], removed: readonly string[] = []): string {
  const lines = [...removed.map((line) => `-${line}`), ...added.map((line) => `+${line}`)];
  return [`diff --git a/${path} b/${path}`, "index 1111111..2222222 100644", `--- a/${path}`, `+++ b/${path}`, `@@ -1,${String(removed.length)} +1,${String(added.length)} @@`, ...lines, ""].join("\n");
}

/** The codes of the problems of a run that made `calls`, when the diff `text` is left out of the prompt. */
function codes(text: string, calls: Calls, log = sessionLog(calls)): string[] {
  const { missing } = shownDiff(text, 10, undefined);
  expect(missing.length).toBeGreaterThan(0);
  return unreadProblems(missing, log).map((item) => item.code);
}

const read = (path: string, lines: readonly string[]): Calls[number] => ({ command: { name: "Read", input: { file_path: `/work/${path}` } }, output: lines.map((line, index) => `${String(index + 1)}\t${line}`).join("\n") });
const bash = (command: string, output: string): Calls[number] => ({ command, output });
const UNREAD = ["REVIEW_UNREAD"];

describe("REQ-011/S-3 what counts as the reading of a file left out of the prompt", () => {
  it("REQ-011/S-3/AC-5 a line shown from another file never counts, whatever it holds", () => {
    const own = part(NEW, OWN);
    expect(codes(own, [read(NEW, OWN)])).toEqual([]);
    const others: Record<string, Calls> = {
      "another test read": [read(OLD, [IMPORT, "const old = 1;"])],
      "a hit in another file": [bash("grep -rn vitest packages/kernel/test", `${OLD}:1:${IMPORT}`)],
      "moved code, read in the old file": [read("packages/kernel/src/old.ts", OWN)],
      "two files in one command": [bash(`head -3 ${OLD}; wc -l ${NEW}`, `${IMPORT}\n201 ${NEW}`)],
      "two files, the output cut": [bash(`cat ${OLD} ${NEW} | head -1`, IMPORT)],
      "a file without an extension beside it": [bash(`cat LICENSE; wc -l ${NEW}`, `${IMPORT}\n201 ${NEW}`)],
      "a command that shows no line of it": [bash(`wc -l ${NEW}`, `201 ${NEW}`)],
      "a refused reading": [{ command: `cat ${NEW}`, output: OWN.join("\n"), answer: "refused" }],
    };
    for (const [name, calls] of Object.entries(others)) expect(codes(own, calls), name).toEqual(UNREAD);
  });

  it("REQ-011/S-3/AC-5 in the diff file, a part counts for the file of its header only", () => {
    const old = part(OLD, OWN);
    const own = part(NEW, OWN);
    const numbered = (text: string, mark: string): string => text.split("\n").map((line, index) => `${String(index + 1)}${mark}${line}`).join("\n");
    const names = (output: string): string => unreadProblems(shownDiff(old + own, 10, undefined).missing, sessionLog([bash("sed -n '1,400p' .fx/story.diff", output)])).map((item) => item.message).join();
    for (const text of [old, numbered(old, "\t"), numbered(old, ":"), numbered(old, "-"), `${numbered(old, "-")}\n999-${own.split("\n")[0] ?? ""}\n`]) {
      expect(names(text)).toContain(NEW);
      expect(names(text)).not.toContain(OLD);
    }
    expect(names(old + own)).toBe("");
    // The list of the headers shows no line of any file.
    const list = names([old, own].map((text) => text.split("\n")[0] ?? "").join("\n"));
    for (const path of [OLD, NEW]) expect(list).toContain(path);
    // Nor does it give its last file the lines that the same command showed next, from the middle of another one.
    const lines = (old + own).split("\n");
    const heads = lines.flatMap((line, index) => (line.startsWith("diff --git ") ? [`${String(index + 1)}:${line}`] : []));
    const next = names([...heads, ...lines.slice(lines.indexOf(`+${IMPORT}`), 40)].join("\n"));
    for (const path of [OLD, NEW]) expect(next).toContain(path);
  });

  it("REQ-011/S-3/AC-5 the message offers a reading of the file itself only when it can count, and names its limits", () => {
    const removed = Array.from({ length: 30 }, (_, index) => `Line ${String(index)} of the part that the story removed.`);
    const said = (added: readonly string[]): string => {
      const now = ["The part of this guide that the story kept.", ...added];
      return unreadProblems(shownDiff(part("docs/guide.md", added, removed), 10, undefined).missing, sessionLog([read("docs/guide.md", now)])).map((item) => item.message).join();
    };
    for (const added of [[], ["See S-4."]]) {
      expect(said(added)).toContain("`diff --git` line");
      expect(said(added)).not.toMatch(/\bRead\b/);
    }
    const long = unreadProblems(shownDiff(part("docs/guide.md", OWN, removed), 10, undefined).missing, sessionLog([])).map((item) => item.message).join();
    expect(long).toMatch(/\bRead\b.*no second command, no pattern.*no other dot or slash/);
  });

  it("REQ-011/S-3/AC-5 every file that can be opened has a way to count", () => {
    const long = `{${'"k":"v",'.repeat(12_000)}}`;
    const colour = Array.from({ length: 50 }, (_, index) => `\u001b[31mred line number ${String(index)}\u001b[0m`);
    const removed = Array.from({ length: 100 }, (_, index) => `export const old${String(index)} = ${String(index)};`);
    const honest: Record<string, [string, Calls]> = {
      "one very long line, in a preview": [part("web/data.json", [long]), [bash("cat web/data.json", `Output too large. Preview (first 2KB):\n${long.slice(0, 2000)}\n...`)]],
      "one very long line, a piece from its middle": [part("web/data.json", [long]), [bash("cut -c 5001-6000 web/data.json 2>/dev/null", long.slice(5000, 6000))]],
      "colour codes": [part("test/colour.txt", colour), [bash("cd /work && cat test/colour.txt", colour.join("\n"))]],
      "colour codes that the tool took out": [part("test/colour.txt", colour), [read("test/colour.txt", ["red line number 0"])]],
      "the removed part alone": [part("src/a.ts", ["export const added = 1;"], removed), [bash("sed -n '1,104p' .fx/story.diff", part("src/a.ts", ["export const added = 1;"], removed).split("\n").slice(0, 104).join("\n"))]],
      "a very long removed line, cut by the tool": [part("web/old.json", [], [long]), [bash("cat .fx/story.diff", `${part("web/old.json", [], [long]).slice(0, 2000)}\n...`)]],
      "a search that numbers the lines after its hit": [part("src/a.ts", [], removed), [bash("grep -n -A104 'a/src/a.ts' .fx/story.diff", part("src/a.ts", [], removed).split("\n").map((line, index) => `${String(index + 9)}${index === 0 ? ":" : "-"}${line}`).join("\n"))]],
      "short lines only": [part("src/b.ts", ["a = 1", "", "}"]), [read("src/b.ts", ["a = 1", "", "}"])]],
      "a deleted file that holds a diff": [part("test/x.diff", [], ["diff --git a/y b/y", "one line of a diff"]), [bash("cat .fx/story.diff", part("test/x.diff", [], ["diff --git a/y b/y", "one line of a diff"]))]],
      "a name that git writes in quotes": [part("x", OWN).replace(/^diff .*$/m, String.raw`diff --git "a/\303\251.ts" "b/\303\251.ts"`), [bash("cat .fx/story.diff", part("x", OWN).replace(/^diff .*$/m, String.raw`diff --git "a/\303\251.ts" "b/\303\251.ts"`))]],
    };
    for (const [name, [text, calls]] of Object.entries(honest)) {
      expect(codes(text, calls), name).toEqual([]);
      expect(codes(text, []), name).toEqual(UNREAD);
    }
    // Nothing to read: no changed line, or blank ones.
    expect(codes(part("src/c.ts", ["", "  "]), [])).toEqual([]);
  });

  it("REQ-011/S-3/AC-5 a line of the log that is not JSON is passed over", () => {
    const [first = "", ...rest] = sessionLog([read(NEW, OWN)]).split("\n");
    expect(codes(part(NEW, OWN), [], [first, "not json", ...rest].join("\n"))).toEqual([]);
    expect(codes(part(NEW, OWN), [], `${first}\nnot json\n`)).toEqual(UNREAD);
  });
});
