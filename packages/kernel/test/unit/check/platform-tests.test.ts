import { describe, expect, it } from "vitest";
import { platformFaults, platformTests, type PlatformSigns } from "../../../src/check/platform-tests.ts";
import type { Problem } from "../../../src/spec/read.ts";

// The contract: `platformTests(files, signs)` takes the path and the text of each file of the tree, and the three lists of
// `platform_tests`. It gives `tests`, each with its `path` and the `why` that shows that it needs macOS, and `problems`
// (CODE-002): a refused line has the `path` of its file, and signs that find nothing give a problem without one.

const SIGNS = { only: ["mac-tool"], helpers: ["openMac"], split: ["runIf(process.platform"] };
const FOLDER = "packages/kernel/test/integration/";

interface File {
  readonly path: string;
  readonly text: string;
}

interface Computed {
  readonly tests: readonly { readonly path: string; readonly why: string }[];
  readonly problems: readonly Problem[];
}

function compute(files: readonly File[], signs: PlatformSigns = SIGNS): Computed {
  return platformTests(files, signs);
}

/** An integration test of this name. */
const integration = (name: string, text: string): File => ({ path: `${FOLDER}${name}.test.ts`, text: `import { it } from "vitest";\n${text}\n` });

const line = (why: string, reason: string): string => `// needs-macos (${why}): ${reason}`;

/** The names of the integration tests that need macOS, in the order of the alphabet. */
function needing(files: readonly File[], signs: PlatformSigns = SIGNS): string[] {
  return compute(files, signs)
    .tests.map(({ path }) => path.replace(FOLDER, "").replace(".test.ts", ""))
    .sort();
}

describe("REQ-095/S-1 the tests that need macOS", () => {
  it("REQ-095/S-1/AC-1 finds a sign, a helper and a function that calls a helper through another, each with what shows it", () => {
    const files = [
      {
        path: "packages/kernel/test/support/mac.ts",
        text: "export async function outer(): Promise<void> {\n  await inner();\n}\n\nexport const inner = async (): Promise<void> => {\n  await openMac();\n};\n",
      },
      integration("a-sign", 'run("mac-tool");'),
      integration("b-helper", "await openMac();"),
      integration("c-outer", "await outer();"),
      integration("d-split", 'it.runIf(process.platform === "darwin")("runs", () => run("mac-tool"));'),
      integration("e-none", 'run("tool");'),
      { path: "packages/kernel/test/unit/f-unit.test.ts", text: 'run("mac-tool");\n' },
    ];
    const { tests, problems } = compute(files);
    expect(problems).toEqual([]);
    expect(needing(files)).toEqual(["a-sign", "b-helper", "c-outer"]);
    const why = new Map(tests.map((test) => [test.path, test.why]));
    expect(why.get(`${FOLDER}a-sign.test.ts`)).toContain("mac-tool");
    expect(why.get(`${FOLDER}b-helper.test.ts`)).toContain("openMac");
    expect(why.get(`${FOLDER}c-outer.test.ts`)).toContain("outer");
  });

  it("REQ-095/S-1/AC-1 does not take a function without a helper, one outside a support folder, or a file that is no integration test", () => {
    const files = [
      { path: "packages/kernel/test/support/plain.ts", text: "export function calm(): void {\n  run();\n}\n\nexport async function wild(): Promise<void> {\n  await openMac();\n}\n" },
      { path: "packages/kernel/src/open.ts", text: "export async function elsewhere(): Promise<void> {\n  await openMac();\n}\n" },
      integration("calm", "calm();"),
      integration("elsewhere", "await elsewhere();"),
      integration("wild", "await wild();"),
      { path: "scripts/test/integration/script.test.ts", text: 'run("mac-tool");\n' },
      { path: "other/test/integration/outside.test.ts", text: 'run("mac-tool");\n' },
      { path: `${FOLDER}notes.ts`, text: 'run("mac-tool");\n' },
    ];
    expect(compute(files).problems).toEqual([]);
    expect(needing(files)).toEqual(["scripts/test/integration/script", "wild"]);
  });

  it("REQ-095/S-1/AC-2 takes a file with a right line, for each of the two words", () => {
    const files = [
      integration("linux", line("fails on Linux", "it starts the sandbox of the agents")),
      integration("ci", line("not on CI", "hosted CI has no such program")),
      integration("sign", 'run("mac-tool");'),
      integration("none", ""),
      // The line gives a reason that the text does not show, so a text of `split` does not silence it.
      integration("split", `${line("fails on Linux", "it runs agents")}\nit.runIf(process.platform === "darwin")("runs", () => {});`),
    ];
    expect(compute(files).problems).toEqual([]);
    expect(needing(files)).toEqual(["ci", "linux", "sign", "split"]);
  });

  it("REQ-095/S-1/AC-2 refuses a line with another word, without a reason, twice in a file, or beside a sign", () => {
    const right = line("fails on Linux", "it runs agents");
    const files = [
      integration("right", right),
      integration("word", line("slow on Linux", "it runs agents")),
      integration("reason", line("fails on Linux", "")),
      integration("two", `${right}\n${line("not on CI", "it is slow")}`),
      integration("useless", `${right}\nrun("mac-tool");`),
      integration("colon", right.replace("):", ")")),
    ];
    const { problems } = compute(files);
    const messages = new Map(problems.map((problem) => [problem.path, problem.message]));
    expect(problems.map((problem) => problem.path).sort()).toEqual(["colon", "reason", "two", "useless", "word"].map((name) => `${FOLDER}${name}.test.ts`));
    // What is wrong: the word that is not known, the reason, the number of lines, and the sign that says it already.
    expect(messages.get(`${FOLDER}word.test.ts`)).toContain("slow on Linux");
    expect(messages.get(`${FOLDER}reason.test.ts`)).toContain("reason");
    expect(messages.get(`${FOLDER}two.test.ts`)).toMatch(/\b(two|2)\b/);
    expect(messages.get(`${FOLDER}useless.test.ts`)).toContain("mac-tool");
    // Without the colon, the form is wrong and the word is right: the message gives the form and does not blame the word.
    expect(messages.get(`${FOLDER}colon.test.ts`)).toMatch(/\(<why>\): <[^>]*reason/);
    expect(messages.get(`${FOLDER}colon.test.ts`)).not.toContain("is not `fails on Linux`");
    for (const problem of problems) expect(problem.code).toMatch(/^[A-Z][A-Z_]+$/);

    // Every comment that is meant as the line and is not it is refused: none is dropped in silence.
    const said = "(its macOS part): it reads the processes";
    const near = [
      `// needs-macOS ${said}`,
      `//needs-macos ${said}`,
      `//  needs-macos ${said}`,
      `/* needs-macos ${said} */`,
      ` * needs-macos ${said}`,
      `needs-macos ${said}`,
      `needs macos ${said}`,
      "needs-macos: it reads the processes",
      `run(); // needs-macos ${said}`,
      "// TODO needs-macos: it reads the processes",
      "// Needs macOS, it reads the processes",
      "// NEEDS_MACOS it reads the processes",
      "// need-mac it reads the processes",
      "// neds-macos it reads the processes",
      "// needs-macso it reads the processes",
      "// needs macso it reads the processes",
      `// macos only ${said}`,
    ];
    const others = [
      "// The reliance is for macOS only, so this file needs macOS.",
      "// it needs a machine with a sandbox",
      "// reads macOS processes",
      'write("// needs-macos (fails on Linux): it is a text");',
      "    \"// needs-macos (\",",
      "const needsMac = { needsMacOS: true };",
      "  needsMac: true,",
      "// needs a cost estimate",
      'const text = "first\\n// needs-macos (fails on Linux): a text";',
    ];
    const comments = (lines: readonly string[]): File[] => lines.map((comment, at) => integration(`c${String(at)}`, comment));
    const refused = compute([integration("sign", 'run("mac-tool");'), ...comments(near)]).problems;
    expect(refused.map(({ path, line }) => `${String(path)}:${String(line)}`)).toEqual(near.map((_, at) => `${FOLDER}c${String(at)}.test.ts:2`));
    expect(compute([integration("sign", 'run("mac-tool");'), ...comments(others)]).problems).toEqual([]);
    // The line is read in a test alone: in a support file it would say nothing.
    const support = { path: "packages/kernel/test/support/reader.ts", text: `${line("its macOS part", "it reads the processes")}\n` };
    expect(compute([integration("sign", 'run("mac-tool");'), support]).problems.map(({ path }) => path)).toEqual([support.path]);
  });

  it("REQ-095/S-1/AC-2 says that the signs find nothing, also when a test has a right line", () => {
    const { problems } = compute([integration("none", ""), integration("right", line("fails on Linux", "it runs agents"))]);
    expect(problems.map((problem) => problem.path)).toEqual([undefined]);
    expect(problems[0]?.message).toContain("find nothing");
  });

  it("REQ-095/S-1/AC-1 sees a call with type arguments, in a test and in a support function", () => {
    const files = [
      { path: "packages/kernel/test/support/typed.ts", text: "export async function typed(): Promise<void> {\n  await openMac<string>(read);\n}\n" },
      integration("direct", "const text = await openMac<string>(read);"),
      integration("nested", "const texts = await openMac<Map<string, string[]>>(read);"),
      integration("through", "await typed();"),
      { path: "packages/kernel/test/support/long.ts", text: `export const boot: Named${"x".repeat(400)} = async () => openMac();\n` },
      integration("long", "await boot();"),
      integration("sign", 'run("mac-tool");'),
    ];
    expect(compute(files).problems).toEqual([]);
    expect(needing(files)).toEqual(["direct", "long", "nested", "sign", "through"]);

    // The time grows with the size of the text, whatever a branch writes: shapes that a careless search reads again and again.
    const support = (name: string, text: string): File => ({ path: `packages/kernel/test/support/${name}.ts`, text });
    const chain = Array.from({ length: 2000 }, (_, at) => `export function step${String(at)}() { return step${String(at + 1)}(); }\n`);
    const hostile = [
      support("chain", `${chain.join("")}export function step2000() { return openMac(); }\n`),
      support("open", "export const open = (\n".repeat(40_000)),
      support("returns", "export const back = (\r".repeat(40_000)),
      integration("unclosed", "openMac<".repeat(40_000)),
      integration("slashes", `${"/* ".repeat(40_000)}\n${"need-".repeat(40_000)}`),
      integration("first", "await step0();"),
    ];
    const start = performance.now();
    expect(needing(hostile)).toEqual(["first"]);
    // A wide bound: a test has no time limit here, and the computation takes far less than a second.
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

// REQ-095/S-2. The contract: `platformFaults(reader, files, signs)` gives what stops one of the three readers, as problems
// (CODE-002). `signs` is undefined when the table has no `platform_tests`. `files` are the paths and the texts of the tree, and
// the deleted list is one of them when it is there again.
type Reader = "guard" | "vitest" | "preflight";
const READERS: readonly Reader[] = ["guard", "vitest", "preflight"];
const LIST = "scripts/macos-integration-tests.txt";

function faultsOf(files: readonly File[], signs: PlatformSigns | undefined): Record<Reader, readonly Problem[]> {
  return { guard: platformFaults("guard", files, signs), vitest: platformFaults("vitest", files, signs), preflight: platformFaults("preflight", files, signs) };
}

describe("REQ-095/S-2 what is a fault for each reader", () => {
  const good = [integration("sign", 'run("mac-tool");'), integration("none", "")];

  it("REQ-095/S-2/AC-4 gives no fault for right signs, and the guard alone a fault when the deleted list is there again", () => {
    expect(faultsOf(good, SIGNS)).toEqual({ guard: [], vitest: [], preflight: [] });

    const { guard, vitest, preflight } = faultsOf([...good, { path: LIST, text: `${FOLDER}sign.test.ts\n` }], SIGNS);
    expect([vitest, preflight]).toEqual([[], []]);
    expect(guard).toHaveLength(1);
    expect(guard[0]?.code).toMatch(/^[A-Z][A-Z_]+$/);
    expect(guard[0]?.message).toContain(LIST);
    expect(guard[0]?.message).toMatch(/delete/i);
    expect(guard[0]?.message).toContain("// needs-macos (");
  });

  it("REQ-095/S-2/AC-4 gives each reader a fault for a line without a reason and for signs that find nothing", () => {
    const refused = faultsOf([...good, integration("wrong", line("fails on Linux", ""))], SIGNS);
    const nothing = faultsOf([integration("none", "")], SIGNS);
    for (const reader of READERS) {
      expect(refused[reader].map(({ path }) => path), reader).toEqual([`${FOLDER}wrong.test.ts`]);
      expect(refused[reader][0]?.message, reader).toContain("reason");
      expect(nothing[reader], reader).toHaveLength(1);
      expect(nothing[reader][0]?.message, reader).toContain("find nothing");
    }
  });

  it("REQ-095/S-2/AC-4 gives the guard and the configurations a fault for missing signs, and the preflight none", () => {
    const missing = faultsOf(good, undefined);
    for (const reader of ["guard", "vitest"] as const) {
      expect(missing[reader], reader).toHaveLength(1);
      expect(missing[reader][0]?.message, reader).toMatch(/\bsigns\b.*\bmissing\b|\bmissing\b.*\bsigns\b/i);
    }
    expect(missing.preflight).toEqual([]);
  });
});

// REQ-095/S-3. The contract: the signs take one more list, `mentions`, which may be missing, and `platformTests` gives one more
// group, `both`, whose items have the `path` of a file for both systems. `tests` stays the group of the files that need macOS.
interface Groups extends Computed {
  readonly both?: readonly { readonly path: string }[];
}

describe("REQ-095/S-3 the tests for both systems", () => {
  const WITH_MENTIONS = { ...SIGNS, mentions: ["process.platform"] };
  const MENTION = "const system = process.platform;";
  const SPLIT = 'it.runIf(process.platform === "darwin")("runs", () => {});';
  const TOOL = 'run("mac-tool");';
  const LINUX_LINE = line("fails on Linux", "it runs agents");
  const PART_LINE = line("its macOS part", "its helper reads the processes");

  const names = (found: readonly { readonly path: string }[] = []): string[] => found.map(({ path }) => path.replace(FOLDER, "").replace(".test.ts", "")).sort();

  it("REQ-095/S-3/AC-1 tells the files for both from those that need macOS and from the others", () => {
    const files = [
      integration("1-mention", MENTION),
      integration("2-split-sign", `${SPLIT}\n${TOOL}`),
      integration("3-mention-sign", `${MENTION}\n${TOOL}`),
      integration("4-part-line", PART_LINE),
      integration("5-mention-line", `${LINUX_LINE}\n${MENTION}`),
      integration("6-split-line", `${LINUX_LINE}\n${SPLIT}`),
      integration("8-none", 'run("tool");'),
    ];
    const needed = ["3-mention-sign", "5-mention-line", "6-split-line"];

    const groups: Groups = compute(files, WITH_MENTIONS);
    expect(groups.problems).toEqual([]);
    expect(names(groups.both)).toEqual(["1-mention", "2-split-sign", "4-part-line"]);
    expect(names(groups.tests)).toEqual(needed);

    const without: Groups = compute(files, SIGNS);
    expect(without.problems).toEqual([]);
    expect(names(without.both)).toEqual(["2-split-sign", "4-part-line"]);
    expect(names(without.tests)).toEqual(needed);
  });

  it("REQ-095/S-3/AC-1 refuses the line `its macOS part` when the text shows both systems or the need for macOS", () => {
    const { problems } = compute(
      [
        integration("sign", TOOL),
        integration("4-part-line", PART_LINE),
        integration("7-mention", `${PART_LINE}\n${MENTION}`),
        integration("9-split", `${PART_LINE}\n${SPLIT}`),
        integration("10-sign", `${PART_LINE}\n${TOOL}`),
      ],
      WITH_MENTIONS,
    );
    expect(names(problems.map(({ path }) => ({ path: path ?? "no path" })))).toEqual(["10-sign", "7-mention", "9-split"]);
    for (const { path, message } of problems) expect(message, path).toContain("says nothing");
  });
});

describe("the tests that reach withStoryRepo", () => {
  const STORY_SIGNS: PlatformSigns = {
    only: ["sandbox-exec", "/private/tmp"],
    helpers: ["withStoryRepo"],
    split: ["skipIf(process.platform", "runIf(process.platform", "expectPlatformRefusal("],
  };
  const MODULES: Readonly<Record<string, string>> = {
    "a.ts": "export async function withStoryRepo<T>(fn) {\n  return fn;\n}\nexport function plain() { return 1; }\n",
    "b.ts": "export async function withRunRepo(fn) {\n  await withStoryRepo(async (repo) => {});\n}\nexport const MATH = 2;\n",
    "c.ts": "export function withDeepRepo(fn) {\n  return withRunRepo(fn);\n}\n/** a comment */\nexport function other() { return 3; }\n",
  };
  const support = (modules: Readonly<Record<string, string>>): File[] =>
    Object.entries(modules).map(([name, text]) => ({ path: `packages/kernel/test/support/${name}`, text }));

  /** Those of `names` whose call in an integration test shows that the test needs macOS. */
  const wrappersAmong = (names: readonly string[], modules: Readonly<Record<string, string>>): string[] =>
    needing([...support(modules), ...names.map((name) => integration(name, `await ${name}(async () => {});`))], STORY_SIGNS);

  it("REQ-043/S-3/AC-1 exempts a file that branches on the platform whatever its marker", () => {
    const files = [
      integration("g", 'it.runIf(process.platform === "darwin")("runs", () => {\n  spawn("sandbox-exec");\n});'),
      integration("h", 'const dir = "/private/tmp/x";\nexpectPlatformRefusal(result);'),
      integration("i", 'describe.skipIf(process.platform !== "darwin")("on macOS", () => {\n  withStoryRepo(async (repo) => {});\n});'),
      integration("story", "await withStoryRepo(async (repo) => {});"),
    ];
    expect(needing(files, STORY_SIGNS)).toEqual(["story"]);
  });

  it("REQ-049/S-6/AC-1 finds the wrappers of withStoryRepo, directly and through another wrapper, sorted by name", () => {
    expect(wrappersAmong(["withDeepRepo", "withRunRepo", "plain", "other"], MODULES)).toEqual(["withDeepRepo", "withRunRepo"]);
  });

  it("REQ-049/S-6/AC-1 finds a wrapper whose wrapper is defined in a later module, and an arrow const", () => {
    const own = {
      "a-outer.ts": "export const withOuterRepo = async (fn) => {\n  await withInnerRepo(fn);\n};\n",
      "z-inner.ts": "export async function withInnerRepo(fn) {\n  await withStoryRepo(fn);\n}\n",
    };
    expect(wrappersAmong(["withOuterRepo", "withInnerRepo"], own)).toEqual(["withInnerRepo", "withOuterRepo"]);
  });

  it("REQ-049/S-6/AC-1 rejects a function whose body ends before a call, a definition and a non-exported function", () => {
    const own = {
      "d.ts":
        "export function early() { return 1; }\nconst later = withStoryRepo(async () => {});\n" +
        "export async function withStoryRepo<T>(fn) {\n  return fn;\n}\n" +
        "function hidden() {\n  return withStoryRepo(async () => {});\n}\n",
      "e.ts": "export function quiet() { return 2; }\n/** a comment */\nexport const NOTE = 'withStoryRepo';\n",
    };
    expect(wrappersAmong(["early", "later", "hidden", "quiet", "NOTE"], own)).toEqual([]);
  });

  it("REQ-049/S-6/AC-1 finds a generic arrow const wrapper, with a type parameter list before its parameters", () => {
    const own = {
      "f.ts": "export const withGenericRepo = async <T>(fn: () => Promise<T>): Promise<T> => {\n  return withStoryRepo(fn);\n};\n",
      "g.ts": "export const withCommaRepo = <T,>(fn: () => Promise<T>) => {\n  return withGenericRepo(fn);\n};\n",
    };
    expect(wrappersAmong(["withCommaRepo", "withGenericRepo"], own)).toEqual(["withCommaRepo", "withGenericRepo"]);
  });

  it("REQ-049/S-6/AC-2 reports a file that calls a wrapper once, and none that branches on the platform or calls no wrapper", () => {
    const files = [
      ...support(MODULES),
      integration("a", "await withDeepRepo(async (repo) => {});"),
      integration("b", "await withRunRepo(async (repo) => {});\nawait withStoryRepo(async (repo) => {});"),
      integration("c", "await withDeepRepo(async (repo) => {});\nexpectPlatformRefusal(result);"),
      integration("d", "expect(plain()).toBe(1);"),
    ];
    expect(needing(files, STORY_SIGNS)).toEqual(["a", "b"]);
    expect(compute(files, STORY_SIGNS).tests[0]?.why).toContain("withDeepRepo");
  });
});
