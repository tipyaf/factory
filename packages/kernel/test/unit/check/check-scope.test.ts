import { describe, expect, it } from "vitest";
import type { TreeFile } from "../../../src/check/box-kernel.ts";
import { alwaysCode, decideScope, documentReaders, parseRawDiff, parseScopeTable, scopeCheck } from "../../../src/check/check-scope.ts";
import type { Problem } from "../../../src/spec/read.ts";

/** The scope and a change, as the story gives them. */
interface Scope {
  readonly kind: string;
  readonly why: string;
  readonly files: readonly { readonly path: string; readonly kind: string; readonly why: string }[];
  readonly tests: readonly string[];
  readonly checks: readonly { readonly id: string; readonly run: boolean; readonly why: string }[];
  readonly problems: readonly Problem[];
}

interface Change {
  readonly path: string;
  readonly oldMode: string | undefined;
  readonly newMode: string | undefined;
}

const ONLY_DOCUMENTS = "only documents changed";
const NOT_STARTED = "no changed file starts it";

const plain = (path: string, text = "text\n"): TreeFile => ({ path, mode: "100644", text });
const changed = (path: string): Change => ({ path, oldMode: "100644", newMode: "100644" });

/** The scope of a change of `paths`, with the tables of the base and of the head equal. */
function scopeOf(tableText: string, paths: readonly string[], files: readonly TreeFile[]): Scope {
  return decideScope({ tableText, headTableText: tableText, changes: paths.map(changed), files });
}

function kindOf(scope: Scope, path: string): string | undefined {
  return scope.files.find((file) => file.path === path)?.kind;
}

function whyOf(scope: Scope, path: string): string {
  return scope.files.find((file) => file.path === path)?.why ?? "";
}

/** The ids of the checks that run, in table order. */
function started(scope: Scope): string[] {
  return scope.checks.filter((check) => check.run).map((check) => check.id);
}

/** The reasons of the checks that do not run, each once. */
function leftOutWhy(scope: Scope): string[] {
  return [...new Set(scope.checks.filter((check) => !check.run).map((check) => check.why))];
}

const TABLE = `format: 1
documents:
  - path: docs/
  - path: docs/guide-a.md
    tests: [test/a.test.ts, test/b.test.ts]
  - path: guide-b.md
    tests: []
checks:
  - ids: [secrets]
    starts: always
  - ids: [emails]
    starts: always
  - ids: [audit]
    starts: always
  - ids: [gitleaks]
    starts: always
  - ids: [typecheck, lint.2-x]
    starts: code
  - ids: [unit]
    starts: tests
  - ids: [build]
    starts: [a/b.ts, src/, '**/package.json', '**/*.test.ts']
platform_tests:
  only: [mac-tool, /mac/tmp]
  helpers: [openMac]
  split: ['runIf(process.platform']
`;

/** `TABLE` with one part replaced; the part must be there. */
function tableWith(from: string, to: string): string {
  expect(TABLE).toContain(from);
  return TABLE.replace(from, to);
}

/** The codes of the problems of a refused table. */
function refusal(text: string): string[] {
  const read = parseScopeTable(text);
  expect(read, text).not.toHaveProperty("table");
  const problems: readonly Problem[] = "problems" in read ? read.problems : [];
  return problems.map((item) => item.code);
}

/** The line and the code of each problem of `text`; an error that is thrown is given as text, so that each case is judged. */
function faultsOf(text: string): string[] {
  try {
    const read = parseScopeTable(text);
    const problems: readonly Problem[] = "problems" in read ? read.problems : [];
    return problems.map((item) => `${String(item.line)} ${item.code}`);
  } catch (error) {
    return [`thrown: ${error instanceof Error ? error.message : "not an error"}`];
  }
}

describe("REQ-067/S-1 parseScopeTable", () => {
  it("REQ-067/S-1/AC-1 gives the table with all its values", () => {
    const read = parseScopeTable(TABLE);
    expect(read).not.toHaveProperty("problems");
    expect(read).toEqual({
      table: {
        documents: [
          { path: "docs/" },
          { path: "docs/guide-a.md", tests: ["test/a.test.ts", "test/b.test.ts"] },
          { path: "guide-b.md", tests: [] },
        ],
        checks: [
          { ids: ["secrets"], starts: "always" },
          { ids: ["emails"], starts: "always" },
          { ids: ["audit"], starts: "always" },
          { ids: ["gitleaks"], starts: "always" },
          { ids: ["typecheck", "lint.2-x"], starts: "code" },
          { ids: ["unit"], starts: "tests" },
          { ids: ["build"], starts: ["a/b.ts", "src/", "**/package.json", "**/*.test.ts"] },
        ],
        platformTests: { only: ["mac-tool", "/mac/tmp"], helpers: ["openMac"], split: ["runIf(process.platform"] },
      },
    });
  });

  it("REQ-067/S-1/AC-1 refuses each fault", () => {
    const notYaml = refusal("format: [1\ndocuments: }");
    expect(notYaml.length).toBeGreaterThan(0);
    expect(new Set(notYaml)).toEqual(new Set(["SCOPE_TABLE_INVALID"]));

    const faults: readonly (readonly [from: string, to: string])[] = [
      ["format: 1\n", "format: 1\nextra: 1\n"],
      ["  - path: docs/\n", "  - path: docs/\n    extra: 1\n"],
      ["    starts: tests\n", "    starts: tests\n    extra: 1\n"],
      ["format: 1\n", "format: 2\n"],
      ["path: guide-b.md", "path: docs/"],
      ["path: guide-b.md", "path: /a"],
      ["path: guide-b.md", "path: a/../b"],
      ["path: guide-b.md", "path: ./a"],
      ["ids: [unit]", "ids: [typecheck]"],
      ["ids: [unit]", "ids: [unit, unit]"],
      ["ids: [unit]", "ids: [Lint]"],
      ["ids: [unit]", `ids: [${"a".repeat(41)}]`],
      ["ids: [unit]", "ids: []"],
      ["starts: tests", "starts: []"],
      ["starts: tests", "starts: never"],
      ["a/b.ts, src/", "src/*.ts, src/"],
      ["a/b.ts, src/", "'**/a*b', src/"],
      ...["secrets", "emails", "audit", "gitleaks"].map((id) => [`ids: [${id}]\n    starts: always`, `ids: [${id}]\n    starts: code`] as const),
    ];
    for (const [from, to] of faults) expect(refusal(tableWith(from, to)), to).toEqual(["SCOPE_TABLE_INVALID"]);
  });

  it("REQ-067/S-1/AC-1 gives one problem for each of two faults", () => {
    expect(refusal(tableWith("path: guide-b.md", "path: /a").replace("ids: [unit]", "ids: [Lint]"))).toEqual(["SCOPE_TABLE_INVALID", "SCOPE_TABLE_INVALID"]);
  });

  it("REQ-067/S-1/AC-1 refuses a second document, and gives each fault at its own line without an error thrown", () => {
    // What follows `---` is never dropped in silence.
    const twoDocuments = faultsOf(`${TABLE}---\nformat: 2\n`).map((fault) => fault.replace(/^\d+ /, ""));
    expect.soft(new Set(twoDocuments)).toEqual(new Set(["SCOPE_TABLE_INVALID"]));

    // A mapping that cannot be made a text is a wrong id or a wrong pattern like any other.
    expect.soft(faultsOf("format: 1\ndocuments: []\nchecks:\n  - { ids: [{ toString: x }], starts: code }\n")).toEqual(["4 SCOPE_TABLE_INVALID"]);
    expect.soft(faultsOf("format: 1\ndocuments: []\nchecks:\n  - { ids: [unit], starts: [{ toString: x }] }\n")).toEqual(["4 SCOPE_TABLE_INVALID"]);

    const wrongTests = "format: 1\ndocuments:\n  - path: docs/\n    tests:\n      - /a.test.ts\n      - x/../b.test.ts\nchecks: []\n";
    expect.soft(faultsOf(wrongTests)).toEqual(["5 SCOPE_TABLE_INVALID", "6 SCOPE_TABLE_INVALID"]);

    // The line of a key too many is the one of the key, not of its value.
    expect.soft(faultsOf("format: 1\ndocuments: []\nchecks: []\nextra:\n  - x\n")).toEqual(["4 SCOPE_TABLE_INVALID"]);
    expect.soft(faultsOf("format: 1\ndocuments:\n  - path: docs/\n    extra:\n      - x\nchecks: []\n")).toEqual(["4 SCOPE_TABLE_INVALID"]);
  });
});

const WIDE_TABLE = `format: 1
documents:
  - path: docs/
  - path: .claude/
  - path: playbooks/
  - path: .factory/
  - path: sub/
checks:
  - ids: [typecheck]
    starts: code
`;

/** One entry of `git diff --raw -z --no-renames`. */
function raw(oldMode: string, newMode: string, status: string, path: string): string {
  const oid = (mode: string): string => (mode === "000000" ? "00000000" : "0a1b2c3d");
  return `:${oldMode} ${newMode} ${oid(oldMode)} ${oid(newMode)} ${status}\0${path}\0`;
}

describe("REQ-067/S-1 the kind of a file", () => {
  it("REQ-067/S-1/AC-2 reads the diff and gives the kind of each file", () => {
    const changes = parseRawDiff(
      [
        raw("100644", "100644", "M", "docs/guide-a.md"),
        raw("100644", "000000", "D", "docs/guide-old.md"),
        raw("000000", "100644", "A", "docs/guide-new.md"),
        raw("100644", "000000", "D", "docs/guide-gone.md"),
        raw("100644", "120000", "T", "docs/guide-link.md"),
        raw("100644", "100755", "M", "docs/guide-run.md"),
        raw("100644", "100644", "M", "src/data.txt"),
      ].join(""),
    );
    expect(changes).toEqual([
      { path: "docs/guide-a.md", oldMode: "100644", newMode: "100644" },
      { path: "docs/guide-old.md", oldMode: "100644", newMode: undefined },
      { path: "docs/guide-new.md", oldMode: undefined, newMode: "100644" },
      { path: "docs/guide-gone.md", oldMode: "100644", newMode: undefined },
      { path: "docs/guide-link.md", oldMode: "100644", newMode: "120000" },
      { path: "docs/guide-run.md", oldMode: "100644", newMode: "100755" },
      { path: "src/data.txt", oldMode: "100644", newMode: "100644" },
    ]);

    const files = ["docs/guide-a.md", "docs/guide-new.md", "docs/guide-link.md", "docs/guide-run.md", "src/data.txt"].map((path) => plain(path));
    const scope: Scope = decideScope({ tableText: WIDE_TABLE, headTableText: WIDE_TABLE, changes, files });
    expect(new Map(scope.files.map((file) => [file.path, file.kind]))).toEqual(
      new Map([
        ["docs/guide-a.md", "document"],
        ["docs/guide-old.md", "document"],
        ["docs/guide-new.md", "document"],
        ["docs/guide-gone.md", "document"],
        ["docs/guide-link.md", "code"],
        ["docs/guide-run.md", "code"],
        ["src/data.txt", "code"],
      ]),
    );
    expect(scope.kind).toBe("code");
    for (const file of scope.files) expect(file.why, file.path).not.toBe("");
  });

  it("REQ-067/S-1/AC-2 gives nothing for a diff cut in the middle of an entry", () => {
    const first = raw("100644", "100644", "M", "docs/guide-a.md");
    const second = raw("100644", "100644", "M", "docs/guide-b.md");
    // Cut in the modes, after the status, and in the path.
    for (const cut of [second.slice(0, 10), second.slice(0, second.indexOf("\0") + 1), second.slice(0, -4)]) {
      expect(parseRawDiff(first + cut), JSON.stringify(cut)).toBeUndefined();
    }
  });

  it("REQ-067/S-1/AC-2 keeps as code what a wide table calls a document", () => {
    const refused = [
      "sub/claude.md",
      "sub/AGENTS.md",
      "sub/SKILL.md",
      ".claude/x.md",
      "sub/.claude/x.md",
      "playbooks/x.md",
      "sub/playbooks/x.md",
      ".factory/rules/x.md",
      ".factory/check-scope.yaml",
      "docs/x.TS",
      ...["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"].map((extension) => `docs/x.${extension}`),
      "docs/guide\nz.md",
    ];
    for (const path of refused) {
      expect(alwaysCode(changed(path)) ?? "", path).not.toBe("");
      const scope = scopeOf(WIDE_TABLE, [path], [plain(path)]);
      expect([kindOf(scope, path), scope.kind], path).toEqual(["code", "code"]);
      expect(whyOf(scope, path), path).not.toBe("");
    }
    // A mode that is not a plain file, on either side.
    for (const mode of ["120000", "160000", "100755"]) {
      expect(alwaysCode({ path: "docs/guide-a.md", oldMode: mode, newMode: "100644" }) ?? "", mode).not.toBe("");
      expect(alwaysCode({ path: "docs/guide-a.md", oldMode: undefined, newMode: mode }) ?? "", mode).not.toBe("");
    }
  });

  it("REQ-067/S-1/AC-2 has no reason against a plain document with a near name", () => {
    for (const path of ["docs/guide-a.md", "docs/claude-guide.md", "sub/my-playbooks/guide-a.md", ".factory/guide-a.md", "docs/guide.ts.md"]) {
      expect(alwaysCode(changed(path)), path).toBeUndefined();
    }
    expect(alwaysCode({ path: "docs/guide-a.md", oldMode: undefined, newMode: "100644" })).toBeUndefined();
    expect(alwaysCode({ path: "docs/guide-a.md", oldMode: "100644", newMode: undefined })).toBeUndefined();
  });
});

const UNIQUE_TEST = "pkg/test/unit/unique.test.ts";
/** An integration test that holds a sign of `PLATFORM_SIGNS`. */
const BOTH_TEST = "packages/pkg/test/integration/both.test.ts";
const ALONE_TEST = "pkg/src/alone.test.ts";
const HELPER = "pkg/test/support/helper.ts";
const PLATFORM_SIGNS = "{ only: [mac-tool] }";

const TREE: readonly TreeFile[] = [
  plain("docs/guide-a.md"),
  plain("docs/alpha/guide-b.md"),
  plain("docs/beta/guide-b.md"),
  plain("docs/guide-c.md"),
  plain("guide-r.md"),
  plain("docs/guide-r.md"),
  plain(UNIQUE_TEST, 'read("docs/guide-a.md");\nread("guide-r.md");\n'),
  plain(BOTH_TEST, 'join("docs", "alpha", "guide-b.md");\nrun("mac-tool");\n'),
  // It holds the first folder of the two documents, not the last one.
  plain(ALONE_TEST, 'find("docs", "guide-b.md");\n'),
  plain(HELPER, 'export const page = "guide-c.md";\n'),
  plain("pkg/src/reader.ts", 'export const page = "docs/guide-a.md";\n'),
];

/** A table with these lines under `documents`. */
function documentsTable(lines: readonly string[], platform = PLATFORM_SIGNS): string {
  return ["format: 1", "documents:", ...lines.map((line) => `  - ${line}`), "checks:", "  - ids: [unit]", "    starts: tests", `platform_tests: ${platform}`, ""].join("\n");
}

describe("REQ-067/S-1 the tests that read a document", () => {
  it("REQ-067/S-1/AC-3 finds the tests by the name, and by the folder when the name is not unique", () => {
    expect(documentReaders("docs/guide-a.md", TREE)).toEqual({ tests: [UNIQUE_TEST] });
    expect(documentReaders("docs/alpha/guide-b.md", TREE)).toEqual({ tests: [BOTH_TEST] });
    expect(documentReaders("docs/beta/guide-b.md", TREE)).toEqual({ tests: [] });
    expect(documentReaders("docs/guide-c.md", TREE)).toEqual({ code: HELPER });
    // At the root there is no folder to ask for.
    expect(documentReaders("guide-r.md", TREE)).toEqual({ tests: [UNIQUE_TEST] });
    const more = [...TREE, plain("a.test.ts", "guide-a.md"), plain("z.test.ts", "guide-a.md")];
    expect(documentReaders("docs/guide-a.md", more.reverse())).toEqual({ tests: ["a.test.ts", UNIQUE_TEST, "z.test.ts"] });

    const table = documentsTable(["path: docs/"]);
    const unique = scopeOf(table, ["docs/guide-a.md"], TREE);
    expect([unique.kind, unique.tests]).toEqual(["tested-document", [UNIQUE_TEST]]);
    const beta = scopeOf(table, ["docs/beta/guide-b.md"], TREE);
    expect([beta.kind, beta.tests]).toEqual(["document", []]);
    const helper = scopeOf(table, ["docs/guide-c.md"], TREE);
    expect(kindOf(helper, "docs/guide-c.md")).toBe("code");
    expect(whyOf(helper, "docs/guide-c.md")).toContain(HELPER);
  });

  it("REQ-067/S-1/AC-3 takes the tests of the entry with the longest path", () => {
    const table = documentsTable([
      `{ path: docs/alpha/, tests: [${UNIQUE_TEST}, ${ALONE_TEST}] }`,
      "{ path: docs/guide-a.md, tests: [] }",
      "path: docs/",
    ]);
    const listed = scopeOf(table, ["docs/alpha/guide-b.md"], TREE);
    expect([listed.kind, listed.tests]).toEqual(["tested-document", [ALONE_TEST, UNIQUE_TEST]]);
    const empty = scopeOf(table, ["docs/guide-a.md"], TREE);
    expect([empty.kind, empty.tests]).toEqual(["document", []]);
    const together = scopeOf(table, ["docs/guide-a.md", "docs/alpha/guide-b.md"], TREE);
    expect([together.kind, kindOf(together, "docs/guide-a.md"), together.tests]).toEqual(["tested-document", "document", [ALONE_TEST, UNIQUE_TEST]]);
  });

  it("REQ-067/S-1/AC-3 makes code of a document whose tests cannot run here", () => {
    const cases: readonly (readonly [table: string, path: string])[] = [
      [documentsTable(["{ path: docs/, tests: [pkg/test/unit/gone.test.ts] }"]), "docs/guide-a.md"],
      // The test needs macOS, whether it is computed or listed by the entry.
      [documentsTable(["path: docs/"]), "docs/alpha/guide-b.md"],
      [documentsTable([`{ path: docs/, tests: [${BOTH_TEST}] }`]), "docs/guide-a.md"],
      [documentsTable(["path: docs/"], "{ only: [absent-tool] }"), "docs/guide-a.md"],
    ];
    for (const [table, path] of cases) {
      const scope = scopeOf(table, [path], TREE);
      expect([scope.kind, kindOf(scope, path)], table).toEqual(["code", "code"]);
      expect(whyOf(scope, path), table).not.toBe("");
    }
  });
});

const PLATFORM_DOC = "docs/guide-a.md";
const READER = "packages/kernel/test/integration/reader.test.ts";
const OTHER = "packages/kernel/test/integration/other.test.ts";
const ALL_SIGNS = "{ only: [mac-tool], helpers: [openMac], split: ['runIf(process.platform'] }";
const PLATFORM_CHECKS = ["secrets", "typecheck", "unit", "docs", "sources"];

/** The scope of a change of `PLATFORM_DOC`, which `READER` reads, with this value of `platform_tests` and these texts of the two tests. */
function platformScope(platform: string | undefined, readerText: string, otherText: string): Scope {
  const lines = [
    "format: 1",
    "documents:",
    "  - path: docs/",
    "checks:",
    "  - { ids: [secrets], starts: always }",
    "  - { ids: [typecheck], starts: code }",
    "  - { ids: [unit], starts: tests }",
    // The document matches the first list, so that only a doubt starts the second one.
    "  - { ids: [docs], starts: [docs/] }",
    "  - { ids: [sources], starts: [src/] }",
    ...(platform === undefined ? [] : [`platform_tests: ${platform}`]),
    "",
  ];
  const files = [plain(PLATFORM_DOC), plain(READER, `read("guide-a.md");\n${readerText}\n`), plain(OTHER, `${otherText}\n`)];
  return scopeOf(lines.join("\n"), [PLATFORM_DOC], files);
}

/** Every reason that the scope gives. */
function reasons(scope: Scope): string {
  return [scope.why, ...scope.files.map((file) => file.why), ...scope.checks.map((check) => check.why)].join("\n");
}

describe("REQ-095/S-1 the tests that need macOS, in the scope of a change", () => {
  it("REQ-095/S-1/AC-3 makes code of a document only when the test that reads it needs macOS", () => {
    const needed = platformScope(ALL_SIGNS, 'run("mac-tool");', "");
    expect.soft([needed.kind, kindOf(needed, PLATFORM_DOC)]).toEqual(["code", "code"]);

    const documents: readonly (readonly [name: string, scope: Scope])[] = [
      ["another test needs macOS", platformScope(ALL_SIGNS, "", "await openMac();")],
      ["only alone", platformScope("{ only: [mac-tool] }", "", 'run("mac-tool");')],
      ["no platform_tests", platformScope(undefined, "", 'run("mac-tool");')],
    ];
    for (const [name, scope] of documents) {
      expect.soft([scope.kind, scope.tests, started(scope)], name).toEqual(["tested-document", [READER], ["secrets", "unit", "docs"]]);
    }
  });

  it("REQ-095/S-1/AC-3 runs every check on a refused line, on signs that find nothing and on a table that is not valid", () => {
    const line = (why: string, reason: string): string => `// needs-macos (${why}): ${reason}`;
    const refused = platformScope(ALL_SIGNS, "await openMac();", line("fails on Linux", ""));
    const refusedElsewhere = platformScope(ALL_SIGNS, "", `run("mac-tool");\n${line("not on CI", "it is slow")}`);
    const nothing = platformScope(ALL_SIGNS, "", line("fails on Linux", "it runs agents"));
    const doubts: readonly (readonly [name: string, scope: Scope, reason: string])[] = [
      ["a line without a reason", refused, OTHER],
      ["a line beside a sign", refusedElsewhere, OTHER],
      ["signs that find nothing", nothing, "find nothing"],
    ];
    for (const [name, scope, reason] of doubts) {
      expect.soft([scope.kind, started(scope)], name).toEqual(["code", PLATFORM_CHECKS]);
      expect.soft(reasons(scope), name).toContain(reason);
    }

    const notValid = [
      "scripts/platform-list.txt",
      "{}",
      "{ only: [] }",
      "{ only: [mac-tool], helpers: openMac }",
      "{ only: [mac-tool], split: 'runIf(process.platform' }",
    ];
    for (const platform of notValid) {
      const scope = platformScope(platform, "", 'run("mac-tool");');
      // No check of such a table is known, so each one that is asked for runs.
      expect.soft([scope.kind, scopeCheck(scope, "sources").run, scopeCheck(scope, "unit").run], platform).toEqual(["code", true, true]);
      expect.soft(reasons(scope), platform).toMatch(/\bvalid\b.*check-scope\.yaml|check-scope\.yaml.*\bvalid\b/);
      expect.soft(refusal(tableWith(TABLE.slice(TABLE.indexOf("platform_tests:")), `platform_tests: ${platform}\n`)), platform).toEqual(["SCOPE_TABLE_INVALID"]);
    }
  });
});

describe("REQ-095/S-3 the texts that name a system, in the table", () => {
  it("REQ-095/S-3/AC-3 runs every check when `mentions` is a text, and keeps the tested document when it is a list", () => {
    const scopeWith = (mentions: string, readerText: string): Scope => platformScope(`{ only: [mac-tool], mentions: ${mentions} }`, readerText, 'run("mac-tool");');

    const wrong = scopeWith("process.platform", "");
    expect.soft(wrong.kind).toBe("code");
    // No check of such a table is known, so each one that is asked for runs.
    for (const id of PLATFORM_CHECKS) expect.soft(scopeCheck(wrong, id).run, id).toBe(true);

    // A document that a test for both systems reads stays a tested document.
    for (const readerText of ["", "const system = process.platform;"]) {
      const right = scopeWith("[process.platform]", readerText);
      expect.soft([right.kind, right.tests, started(right)], readerText).toEqual(["tested-document", [READER], ["secrets", "unit", "docs"]]);
    }
  });
});

const STARTS_TABLE = `format: 1
documents:
  - path: docs/
  - path: .github/guide-h.md
checks:
  - ids: [secrets]
    starts: always
  - ids: [typecheck, lint]
    starts: code
  - ids: [unit]
    starts: tests
  - ids: [types]
    starts: ['**/*.ts']
  - ids: [workflows]
    starts: [.github/]
`;
const EVERY_CHECK = ["secrets", "typecheck", "lint", "unit", "types", "workflows"];

const STARTS_TREE: readonly TreeFile[] = [
  plain("docs/guide-a.md"),
  plain("docs/guide-t.md"),
  plain(".github/guide-h.md"),
  plain(".github/ci.yml"),
  plain("src/a.ts"),
  plain("src/data.txt"),
  plain("test/t.test.ts", "guide-t.md"),
];

describe("REQ-067/S-1 the checks that start", () => {
  it("REQ-067/S-1/AC-4 starts the checks of each kind of change", () => {
    const of = (...paths: string[]): Scope => scopeOf(STARTS_TABLE, paths, STARTS_TREE);

    const document = of("docs/guide-a.md");
    expect(document.checks.map((check) => check.id)).toEqual(EVERY_CHECK);
    expect([document.kind, started(document), leftOutWhy(document)]).toEqual(["document", ["secrets"], [ONLY_DOCUMENTS]]);
    expect(scopeCheck(document, "unit")).toEqual({ run: false, why: ONLY_DOCUMENTS });
    expect(scopeCheck(document, "secrets").run).toBe(true);

    const tested = of("docs/guide-t.md");
    expect([tested.kind, tested.tests, started(tested), leftOutWhy(tested)]).toEqual(["tested-document", ["test/t.test.ts"], ["secrets", "unit"], [ONLY_DOCUMENTS]]);

    const typed = of("src/a.ts");
    expect([typed.kind, started(typed), leftOutWhy(typed)]).toEqual(["code", ["secrets", "typecheck", "lint", "unit", "types"], [NOT_STARTED]]);
    expect(scopeCheck(typed, "workflows")).toEqual({ run: false, why: NOT_STARTED });

    const workflow = of(".github/ci.yml", "docs/guide-a.md");
    expect([workflow.kind, started(workflow), leftOutWhy(workflow)]).toEqual(["code", ["secrets", "typecheck", "lint", "unit", "workflows"], [NOT_STARTED]]);

    expect(started(of("src/data.txt"))).toEqual(EVERY_CHECK);
    // One unmatched code file is enough, next to a matched one.
    expect(started(of("src/a.ts", "src/data.txt"))).toEqual(EVERY_CHECK);

    // A document that matches a pattern starts its list.
    const hidden = of(".github/guide-h.md");
    expect([hidden.kind, started(hidden), leftOutWhy(hidden)]).toEqual(["document", ["secrets", "workflows"], [ONLY_DOCUMENTS]]);

    for (const scope of [document, tested, typed, workflow]) {
      for (const check of scope.checks) expect(check.why, check.id).not.toBe("");
    }
  });

  it("REQ-067/S-1/AC-4 leaves no check out when something is absent or cannot be read", () => {
    const input = { tableText: STARTS_TABLE, headTableText: STARTS_TABLE, changes: [changed("docs/guide-a.md")], files: STARTS_TREE };
    const cases: readonly (readonly [name: string, scope: Scope, checks: readonly string[]])[] = [
      ["no table", decideScope({ ...input, tableText: undefined }), []],
      ["invalid table", decideScope({ ...input, tableText: STARTS_TABLE.replace("format: 1", "format: 2") }), []],
      ["no change", decideScope({ ...input, changes: [] }), EVERY_CHECK],
      ["changes that cannot be read", decideScope({ ...input, changes: undefined }), EVERY_CHECK],
      ["a tree that cannot be read", decideScope({ ...input, files: undefined }), EVERY_CHECK],
    ];
    for (const [name, scope, checks] of cases) {
      expect(scope.kind, name).toBe("code");
      expect(scope.why, name).not.toBe("");
      expect(scope.checks.map((check) => check.id), name).toEqual(checks);
      expect(started(scope), name).toEqual(checks);
      expect(scopeCheck(scope, "unit").run, name).toBe(true);
    }
    const unknown = scopeCheck(decideScope(input), "unknown-id");
    expect(unknown.run).toBe(true);
    expect(unknown.why).not.toBe("");
  });

  it("REQ-067/S-1/AC-4 matches a pattern by case, with hidden files and the root", () => {
    const cases: readonly (readonly [pattern: string, path: string, matches: boolean])[] = [
      ["a/b.txt", "a/b.txt", true],
      ["a/b.txt", "x/a/b.txt", false],
      ["a/b.txt", "a/bxtxt", false],
      ["a/b/", "a/b/c/.d.txt", true],
      ["a/b/", "a/bc.txt", false],
      ["a/b/", "x/a/b/c.txt", false],
      ["**/name.json", "name.json", true],
      ["**/name.json", ".hidden/deep/name.json", true],
      ["**/name.json", "a/other-name.json", false],
      ["**/name.json", "a/Name.json", false],
      ["**/*.yml", "ci.yml", true],
      ["**/*.yml", ".github/workflows/.ci.yml", true],
      ["**/*.yml", "a/ci.YML", false],
      ["**/*.yml", "a/ci.yml.txt", false],
      ["**/*.yml", "a.yml/ci.txt", false],
    ];
    for (const [pattern, path, matches] of cases) {
      // The second check matches the file, so that the first one runs for its own pattern only.
      const table = `format: 1\ndocuments: []\nchecks:\n  - ids: [judged]\n    starts: ['${pattern}']\n  - ids: [other]\n    starts: ['${path}']\n`;
      const scope = scopeOf(table, [path], [plain(path)]);
      expect(started(scope), `${pattern} ${path}`).toEqual(matches ? ["judged", "other"] : ["other"]);
    }
  });
});
