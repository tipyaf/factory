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
const grep = (path: string, output_mode: string, output: string): Calls[number] => ({ command: { name: "Grep", input: { pattern: "own", path, output_mode } }, output });
const UNREAD = ["REVIEW_UNREAD"];
/** The commands that only display the file `path`: every form that the story and the message name, one by one. */
const displays = (path: string): string[] => [
  ...[`cat ${path}`, `cat -n ${path}`, `nl ${path}`],
  ...["head", "tail"].flatMap((command) => [`${command} ${path}`, `${command} -20 ${path}`, `${command} -n 20 ${path}`, `${command} -c 900 ${path}`]),
  ...[`sed -n 5p ${path}`, `sed -n 1,20p ${path}`, `sed -n '1,20p;40,$p' ${path}`, `sed -n "1,20p;40,60p" ${path}`],
];

describe("REQ-011/S-3 what counts as the reading of a file left out of the prompt", () => {
  it("REQ-011/S-3/AC-5 a line shown from another file never counts, whatever it holds", () => {
    const own = part(NEW, OWN);
    expect(codes(own, [read(NEW, OWN)])).toEqual([]);
    const others: Record<string, Calls> = {
      "another test read": [read(OLD, [IMPORT, "const old = 1;"])],
      "a file of the same path in another folder, read": [read(`old/${NEW}`, OWN)],
      "a file of the same path in another folder, searched": [grep(`old/${NEW}`, "content", OWN.join("\n"))],
      "a hit in another file": [bash("grep -rn vitest packages/kernel/test", `${OLD}:1:${IMPORT}`)],
      "moved code, read in the old file": [read("packages/kernel/src/old.ts", OWN)],
      "two files in one command": [bash(`head -3 ${OLD}; wc -l ${NEW}`, `${IMPORT}\n201 ${NEW}`)],
      "two files, the output cut": [bash(`cat ${OLD} ${NEW} | head -1`, IMPORT)],
      "a file without an extension beside it": [bash(`cat LICENSE; wc -l ${NEW}`, `${IMPORT}\n201 ${NEW}`)],
      "a command that shows no line of it": [bash(`wc -l ${NEW}`, `201 ${NEW}`)],
      "the test run, with its printed titles": [bash(`pnpm vitest run ${NEW}`, ` \u2713 ${NEW} > ${OWN[1] ?? ""} 1ms\n Tests  1 passed (1)`)],
      "a script that names it and prints another file": [bash(`python3 - ${NEW} <<'EOF'\nprint(open("${OLD}").read())\nEOF`, `${IMPORT}\nconst old = 1;`)],
      "a refused reading": [{ command: `cat ${NEW}`, output: OWN.join("\n"), answer: "refused" }],
    };
    for (const [name, calls] of Object.entries(others)) expect(codes(own, calls), name).toEqual(UNREAD);
  });

  it("REQ-011/S-3/AC-5 a command counts only when its whole text is one that displays this file alone", () => {
    const own = part(NEW, OWN);
    const shown = OWN.join("\n");
    const message = unreadProblems(shownDiff(own, 10, undefined).missing, sessionLog([])).map((item) => item.message).join();
    for (const path of [NEW, `./${NEW}`, `/work/${NEW}`, `'${NEW}'`, `"${NEW}"`]) {
      for (const command of displays(path)) {
        for (const whole of [command, `cd /work && ${command}`, `cd '/work' && ${command}`, `cd "/work" && ${command} 2>/dev/null`, `${command} 2>&1`]) expect(codes(own, [bash(whole, shown)]), whole).toEqual([]);
        expect(message).toContain(`\`${command.split(" ")[0] ?? ""}`);
      }
    }
    for (const path of [NEW, `./${NEW}`, `/work/${NEW}`]) {
      expect(codes(own, [{ command: { name: "Read", input: { file_path: path } }, output: shown }]), path).toEqual([]);
      expect(codes(own, [grep(path, "content", shown)]), path).toEqual([]);
    }
    const refused = [
      ...displays(NEW).flatMap((command) => [`${command} ${OLD}`, `${command} LICENSE`, `${command} | head -5`, `${command}; cat LICENSE`, `${command}\ncat LICENSE`, `${command} && cat LICENSE`, `${command} < LICENSE`, `cd /other && ${command}`]),
      ...["cat LICENSE", "cat -n 20", "head -n 5 LICENSE", "tail -f", "sed", "sed -n '1r LICENSE'", "sed -n '1e cat LICENSE'", "sed -n -f", 'sed -n "1,$p"', "sed -n $(cat LICENSE)", "node", "node --test", "xargs cat <", "bat", "$(cat LICENSE)", "X=1 cat"].map((start) => `${start} ${NEW}`),
      `cat packages/*/test/unit/new.test.ts`,
      `cat old/${NEW}`,
      `cat ../repo/${NEW}`,
    ];
    for (const command of refused) expect(codes(own, [bash(command, shown)]), command).toEqual(UNREAD);
    expect(codes(own, [grep("packages/kernel/test", "content", shown)])).toEqual(UNREAD);
    // The other modes of a search give names and numbers, which a file of short lines may hold.
    expect(codes(part("VERSION", ["1"]), [grep("VERSION", "count", "VERSION:1")])).toEqual(UNREAD);
  });

  it("REQ-011/S-3/AC-5 a path that the shell would split or expand counts in quotes only", () => {
    for (const path of ["docs/a guide.md", "app/[id]/page.tsx", "src/{a,b}.ts", "src/$x.ts", "~a/b.ts"]) {
      const text = part(path, OWN);
      expect(codes(text, [bash(`cat ${path}`, OWN.join("\n"))]), path).toEqual(UNREAD);
      expect(codes(text, [bash(`cat '${path}'`, OWN.join("\n"))]), path).toEqual([]);
      // Between double quotes the shell still expands a `$`.
      expect(codes(text, [bash(`cat "${path}"`, OWN.join("\n"))]), path).toEqual(path.includes("$") ? UNREAD : []);
    }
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
    // After the first `@@` line of a file, the lines of another one still do not count.
    expect(names([...own.split("\n").slice(0, 5), ...old.split("\n").slice(8, 40)].join("\n"))).toContain(NEW);
    // Nor does it give its last file the lines that the same command showed next, from the middle of another one.
    const lines = (old + own).split("\n");
    const heads = lines.flatMap((line, index) => (line.startsWith("diff --git ") ? [`${String(index + 1)}:${line}`] : []));
    const next = names([...heads, ...lines.slice(lines.indexOf(`+${IMPORT}`), 40)].join("\n"));
    for (const path of [OLD, NEW]) expect(next).toContain(path);
  });

  it("REQ-011/S-3/AC-5 the message offers a reading of the file itself only when it can count", () => {
    const removed = Array.from({ length: 30 }, (_, index) => `Line ${String(index)} of the part that the story removed.`);
    const said = (added: readonly string[]): string => {
      const now = ["The part of this guide that the story kept.", ...added];
      return unreadProblems(shownDiff(part("docs/guide.md", added, removed), 10, undefined).missing, sessionLog([read("docs/guide.md", now)])).map((item) => item.message).join();
    };
    for (const added of [[], ["See S-4."]]) {
      expect(said(added)).toContain("`diff --git` line");
      expect(said(added)).not.toMatch(/\bRead\b/);
    }
    // The name that git writes in quotes is not the one that a call holds.
    const quoted = part("x", OWN).replaceAll(/([ab])\/x$/gm, String.raw`"$1/\303\251.ts"`);
    const problems = [quoted, part("docs/guide.md", OWN, removed)].map((text) => unreadProblems(shownDiff(text, 10, undefined).missing, sessionLog([])).map((item) => item.message).join());
    expect(problems.map((message) => /\bRead\b/.test(message))).toEqual([false, true]);
  });

  it("REQ-011/S-3/AC-5 every file that can be opened has a way to count", () => {
    const long = `{${'"k":"v",'.repeat(12_000)}}`;
    const colour = Array.from({ length: 50 }, (_, index) => `\u001b[31mred line number ${String(index)}\u001b[0m`);
    const removed = Array.from({ length: 100 }, (_, index) => `export const old${String(index)} = ${String(index)};`);
    const honest: Record<string, [string, Calls]> = {
      "one very long line, in a preview": [part("web/data.json", [long]), [bash("cat web/data.json", `Output too large. Preview (first 2KB):\n${long.slice(0, 2000)}\n...`)]],
      "one very long line, a piece from its end": [part("web/data.json", [long]), [bash("tail -c 1000 web/data.json 2>/dev/null", long.slice(-1000))]],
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
