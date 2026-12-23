import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { parseCheckoutList, parseProject } from "../../../src/rules/boundary.ts";

const MIB = 1024 * 1024;
const LIST = "format: 1\ncheckouts:\n  - path: /work/one\n  - path: /work/two\n";
const PROJECT = "project:\n  id: alpha\n";

/** The distinct codes: how many times one fault is reported is not fixed by the story. */
function codes(result: { readonly ok: true } | { readonly ok: false; readonly problems: readonly Problem[] }): string[] {
  return result.ok ? [] : [...new Set(result.problems.map((problem) => problem.code))];
}

/** `text` with a YAML comment after it, up to `size` bytes. */
function padded(text: string, size: number): string {
  return `${text}#${"x".repeat(size - Buffer.byteLength(text) - 1)}`;
}

function listOf(...paths: readonly string[]): string {
  return `format: 1\ncheckouts:\n${paths.map((path) => `  - path: ${path}\n`).join("")}`;
}

describe("REQ-059/S-3 parseCheckoutList and parseProject", () => {
  it("REQ-059/S-3/AC-1 a valid list gives its paths in order, a project its id and its main branch", () => {
    expect(parseCheckoutList(LIST)).toEqual({ ok: true, paths: ["/work/one", "/work/two"] });
    expect(parseCheckoutList(listOf("/work/two", "/work/one"))).toEqual({ ok: true, paths: ["/work/two", "/work/one"] });
    expect(parseCheckoutList(padded(LIST, MIB)).ok, "a list of 1 MiB").toBe(true);

    const branch = "  repositories:\n    - { url: https://example.invalid/alpha, main_branch: trunk }\n";
    expect(parseProject(`${PROJECT}${branch}`)).toEqual({ ok: true, id: "alpha", mainBranch: "trunk" });
    expect(parseProject(PROJECT)).toEqual({ ok: true, id: "alpha", mainBranch: "main" });
    // The other keys are the kernel's: they are not judged here.
    expect(parseProject(`format: 9\nunknown: [1]\n${PROJECT}`)).toEqual({ ok: true, id: "alpha", mainBranch: "main" });
    const longest = `a${"-".repeat(63)}`;
    expect(parseProject(`project:\n  id: ${longest}\n`)).toEqual({ ok: true, id: longest, mainBranch: "main" });
  });

  it("REQ-059/S-3/AC-1 a list that is not exactly the format is LIST_INVALID, LIST_DUPLICATE or LIST_EMPTY", () => {
    const invalid: Readonly<Record<string, string>> = {
      "an unknown key at the top": `${LIST}extra: 1\n`,
      "an unknown key in an item": `${LIST}    name: two\n`,
      "another format": LIST.replace("format: 1", "format: 2"),
      "no format": LIST.replace("format: 1\n", ""),
      "a relative path": listOf("/work/one", "work/two"),
      "a path with a .. part": listOf("/work/../one"),
      "a path with a . part": listOf("/work/./one"),
      "a path with a doubled slash": listOf("/work//one"),
      "a path with a final slash": listOf("/work/one/"),
      "a path that is not a text": listOf("7"),
      "a list that is a text": "format: 1\ncheckouts: /work/one\n",
      "not YAML": "format: 1\ncheckouts: [\n",
      "over 1 MiB": padded(LIST, MIB + 1),
      "over 1 MiB in bytes, not in characters": `${LIST}#${"é".repeat(MIB / 2)}`,
    };
    for (const [name, text] of Object.entries(invalid)) expect(codes(parseCheckoutList(text)), name).toEqual(["LIST_INVALID"]);
    expect(codes(parseCheckoutList(listOf("/work/one", "/work/one")))).toEqual(["LIST_DUPLICATE"]);
    expect(codes(parseCheckoutList("format: 1\ncheckouts: []\n"))).toEqual(["LIST_EMPTY"]);
  });

  it("REQ-059/S-3/AC-1 a project without a valid id is PROJECT_ID_INVALID", () => {
    const invalid: Readonly<Record<string, string>> = {
      "an id with a capital and a space": "project:\n  id: Bad Id\n",
      "an id that starts with a hyphen": "project:\n  id: -alpha\n",
      "an id of 65 characters": `project:\n  id: ${"a".repeat(65)}\n`,
      "no id": "project:\n  name: alpha\n",
      "an empty text": "",
      "not YAML": "project: [\n",
      "over 1 MiB": padded(PROJECT, MIB + 1),
    };
    for (const [name, text] of Object.entries(invalid)) expect(codes(parseProject(text)), name).toEqual(["PROJECT_ID_INVALID"]);
  });
});
