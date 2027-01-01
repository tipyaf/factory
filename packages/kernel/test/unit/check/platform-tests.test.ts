import { describe, expect, it } from "vitest";
import { platformTests } from "../../../src/check/platform-tests.ts";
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

function compute(files: readonly File[]): Computed {
  return platformTests(files, SIGNS);
}

/** An integration test of this name. */
const integration = (name: string, text: string): File => ({ path: `${FOLDER}${name}.test.ts`, text: `import { it } from "vitest";\n${text}\n` });

const line = (why: string, reason: string): string => `// needs-macos (${why}): ${reason}`;

/** The names of the integration tests that need macOS, in the order of the alphabet. */
function needing(files: readonly File[]): string[] {
  return compute(files)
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
      integration("sign", 'run("mac-tool");'),
    ];
    expect(compute(files).problems).toEqual([]);
    expect(needing(files)).toEqual(["direct", "nested", "sign", "through"]);
  });
});
