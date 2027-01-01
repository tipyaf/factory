import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fakeClaude,
  fx,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withoutTestChecks,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const READER_FILE = "packages/kernel/test/support/reader.ts";
/** A test of another story; it sorts before the story's own test file. */
const OLDER_TEST_FILE = "packages/kernel/test/unit/area.test.ts";
const HELPER_FILE = "packages/kernel/test/support/helper.ts";
/** A support file of types only, so that a test may still import it once it is gone. */
const SHAPE_FILE = "packages/kernel/test/support/shape.ts";
const MARKER = "// REFUSED_AFTER_GREEN";
const READER = "export const four = 4;\n";
const HELPER = "export const helper = 1;\n";
const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };

/** The red test, which also uses a value of a support file. */
function redTestWith(name: string, file: string): string {
  return `import { ${name} } from "../support/${file}";\n${RED_TEST}it("REQ-010/S-1/AC-2 halves the support value", () => { expect(half(${name})).toBe(${name} / 2); });\n`;
}

/** The test of another story, whose criterion is REQ-009/S-1/AC-1. */
function olderTest(head: string, value: string): string {
  return `import { expect, it } from "vitest";\n${head}it("REQ-009/S-1/AC-1 area", () => { expect(${value} * 2).toBe(8); });\n`;
}

/** Holds once `math.ts` exists, so never at red. */
const WITH_CODE = `existsSync(${JSON.stringify(MATH_FILE)})`;
/** Holds while `math.ts` uses the type `Missing`, which it does not declare: values read from it are unsafe. */
const WITH_MISSING_TYPE = `${WITH_CODE} && readFileSync(${JSON.stringify(MATH_FILE)}, "utf8").includes("Missing")`;

/** A lint rule that reports the marker line of a file under `test/` when the code is in the state `when`. */
const eslintConfig = (when: string): string => [
  'import { existsSync, readFileSync } from "node:fs";',
  'import tseslint from "typescript-eslint";',
  "const afterGreen = {",
  '  meta: { type: "problem", schema: [] },',
  "  create(context) {",
  "    return {",
  "      Program() {",
  `        const index = context.sourceCode.text.split("\\n").indexOf(${JSON.stringify(MARKER)});`,
  `        if (index >= 0 && ${when}) context.report({ loc: { line: index + 1, column: 0 }, message: "Refused line." });`,
  "      },",
  "    };",
  "  },",
  "};",
  "export default [",
  '  { files: ["packages/kernel/test/**/*.ts"], languageOptions: { parser: tseslint.parser }, plugins: { demo: { rules: { "after-green": afterGreen } } }, rules: { "demo/after-green": "error" } },',
  "];",
  "",
].join("\n");

const lintFiles = (when: string): Record<string, string> => ({
  "eslint.config.js": eslintConfig(when),
  "package.json": JSON.stringify(
    { ...(JSON.parse(PROJECT_FILES["package.json"] ?? "{}") as object), scripts: { typecheck: "tsc -p tsconfig.json", lint: "eslint packages/kernel/test" } },
    null,
    2,
  ),
});
const LINT_FILES = lintFiles(WITH_CODE);

/** A workspace of two packages whose type checks run with `pnpm -r`, as in this repository; `coreMath` is in the one that is not the component. */
function workspaceFiles(coreMath: string): Record<string, string> {
  const files: Record<string, string> = {
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
    "package.json": JSON.stringify({ name: "demo", private: true, type: "module", scripts: { typecheck: "pnpm -r typecheck", lint: "eslint packages/kernel/test" } }),
    "packages/core/src/math.ts": coreMath,
  };
  for (const name of ["core", "kernel"]) {
    files[`packages/${name}/package.json`] = JSON.stringify({ name: `@demo/${name}`, private: true, type: "module", scripts: { typecheck: "tsc -p tsconfig.json" } });
    files[`packages/${name}/tsconfig.json`] = JSON.stringify({ extends: "../../tsconfig.json", include: ["src"] });
  }
  return files;
}

/** A profile rule CODE-009, unknown to the linter, that names the line `index` of `file` once `math.ts` exists. */
async function filesWithScriptRule(file = READER_FILE, index = `existsSync(file) ? readFileSync(file, "utf8").split("\\n").indexOf(${JSON.stringify(MARKER)}) : -1`): Promise<Record<string, string>> {
  const profile = withoutTestChecks(await readFile(join(repoRoot, ".factory", "profiles", "node-ts.yaml"), "utf8"));
  return {
    ".factory/profiles/node-ts.yaml": profile.replace("rules:\n", 'rules:\n  - { id: CODE-009, check: "node tools/check.mjs" }\n'),
    "tools/check.mjs": [
      'import { existsSync, readFileSync } from "node:fs";',
      `const file = ${JSON.stringify(file)};`,
      `const index = ${index};`,
      `if (index >= 0 && ${WITH_CODE}) {`,
      "  console.log(`${file}:${index + 1}: refused line`);",
      "  process.exit(1);",
      "}",
      "",
    ].join("\n"),
  };
}

interface Step {
  readonly code: number;
  readonly output: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

/** Runs one story command with a fake agent that plays `runs`. */
async function play(repo: StoryRepo, command: string, name: string, runs: readonly FakeRun[]): Promise<Step> {
  const fake = await fakeClaude(join(repo.root, "..", `fake-${name}`), runs);
  const result = await fx(["story", command, TARGET], repo.root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

async function redThenGreen(repo: StoryRepo, write: Readonly<Record<string, string>>, runs: readonly FakeRun[] = [GOOD], deleted: readonly string[] = []): Promise<Step> {
  for (const command of ["start", "red"]) {
    const result = await play(repo, command, command, [{ write, delete: deleted }]);
    expect(result.code, result.output).toBe(0);
  }
  return play(repo, "green", "green", runs);
}

function ofStep(steps: readonly Record<string, unknown>[], step: string): Record<string, unknown>[] {
  return steps.filter((record) => record["target"] === TARGET && record["step"] === step);
}

/** A story whose red wrote the refused reader: a dispute whose claim holds `cause`, a ruling that changes the reader only, then green. */
async function expectSettledByDispute(repo: StoryRepo, cause: string): Promise<void> {
  const refused = await redThenGreen(repo, { [RED_TEST_FILE]: redTestWith("four", "reader.ts"), [READER_FILE]: `${READER}${MARKER}\n` });
  expect(refused.code, refused.output).toBe(1);
  const disputes = ofStep(refused.steps, "dispute");
  expect(disputes, refused.output).toHaveLength(1);
  expect(disputes[0]).toMatchObject({ n: 1, test: RED_TEST_FILE, title: "REQ-010/S-1/AC-1 doubles", criterion: "REQ-010/S-1/AC-1" });
  expect(String(disputes[0]?.["evidence"])).toContain(`${READER_FILE}:2`);
  expect(String(disputes[0]?.["claim"])).toContain(cause);
  expect(String(disputes[0]?.["claim"])).toContain(`The fault is in ${READER_FILE}, a support file that this story's red wrote.`);
  expect(ofStep(refused.steps, "defect")).toEqual([]);
  expect(refused.prompts).toHaveLength(1);

  const ruling = 'format: 1\nverdict: accepted\nreason: "The support file is clean now."\n';
  const arbitrated = await play(repo, "arbitrate", "arbitrate", [{ write: { [READER_FILE]: READER, ".fx/ruling.yaml": ruling } }]);
  expect(arbitrated.code, arbitrated.output).toBe(0);
  expect(ofStep(arbitrated.steps, "ruling").map((record) => record["verdict"])).toEqual(["accepted"]);

  const green = await play(repo, "green", "green-again", [GOOD]);
  expect(green.code, green.output).toBe(0);
  expect(ofStep(green.steps, "green")).toHaveLength(1);
}

describe("REQ-064/S-2 green on a fault in a support file", () => {
  it("REQ-064/S-2/AC-2 the linter's refusal of the story's own support file is settled by a dispute, that of another one stops the story", async () => {
    await withStoryRepo((repo) => expectSettledByDispute(repo, "with the code in place, the linter rejects this story's tests"), LINT_FILES);

    await withStoryRepo(async (repo) => {
      const result = await redThenGreen(repo, { [RED_TEST_FILE]: redTestWith("helper", "helper.ts") });
      expect(result.code, result.output).toBe(1);
      expect(ofStep(result.steps, "dispute")).toEqual([]);
      const defects = ofStep(result.steps, "defect");
      expect(defects.map((record) => record["kind"])).toEqual(["stuck"]);
      const problems = JSON.stringify(defects[0]?.["problems"]);
      expect(problems).toContain("CHECK_OUT_OF_REACH");
      expect(problems).toContain(HELPER_FILE);
    }, { ...LINT_FILES, [HELPER_FILE]: `${HELPER}${MARKER}\n` });
  });

  it("REQ-064/S-2/AC-2 a place that a check other than the linter names in the story's own support file is settled by a dispute too", async () => {
    await withStoryRepo((repo) => expectSettledByDispute(repo, "the check rule CODE-009 fails only in the story's tests"), await filesWithScriptRule());
  });

  it("REQ-064/S-2/AC-2 a fault in the story's own support file is a dispute when an older test that the red changed imports it first", async () => {
    await withStoryRepo(async (repo) => {
      const refused = await redThenGreen(repo, {
        [RED_TEST_FILE]: redTestWith("four", "reader.ts"),
        [OLDER_TEST_FILE]: olderTest('import { four } from "../support/reader.ts";\n', "four"),
        [READER_FILE]: `${READER}${MARKER}\n`,
      });
      expect(refused.code, refused.output).toBe(1);
      expect(ofStep(refused.steps, "defect"), refused.output).toEqual([]);
      const disputes = ofStep(refused.steps, "dispute");
      expect(disputes, refused.output).toHaveLength(1);
      expect(String(disputes[0]?.["evidence"])).toContain(`${READER_FILE}:2`);
      expect(String(disputes[0]?.["claim"])).toContain(`The fault is in ${READER_FILE}, a support file that this story's red wrote.`);
    }, { ...(await filesWithScriptRule()), [OLDER_TEST_FILE]: olderTest("", "4") });
  });

  it("REQ-064/S-2/AC-2 a support file that the red deleted opens no dispute", async () => {
    await withStoryRepo(async (repo) => {
      const test = `import type { Shape } from "../support/shape.ts";\nexport type { Shape };\n${RED_TEST}`;
      const result = await redThenGreen(repo, { [RED_TEST_FILE]: test }, [GOOD], [SHAPE_FILE]);
      expect(result.code, result.output).toBe(1);
      expect(ofStep(result.steps, "dispute"), result.output).toEqual([]);
      const defects = ofStep(result.steps, "defect");
      expect(defects.map((record) => record["kind"])).toEqual(["stuck"]);
      expect(JSON.stringify(defects[0]?.["problems"])).toContain(`CHECK_OUT_OF_REACH","message":"rule CODE-009 fails out of the developer's reach: ${SHAPE_FILE}:1`);
    }, { ...(await filesWithScriptRule(SHAPE_FILE, "0")), [SHAPE_FILE]: "export interface Shape { readonly side: number }\n" });
  });
});

describe("REQ-064/S-2 green on a fault of the product code that shows in the tests too", () => {
  /** The type check names `math.ts` and the rule ends there; the linter alone would name the line of the tests that reads its value. */
  const MISSING_TYPE: FakeRun = { write: { [MATH_FILE]: MATH_GOOD.replace("half(n: number): number", "half(n: number): Missing") } };

  async function expectDeveloperRetry(write: Readonly<Record<string, string>>, files: Readonly<Record<string, string>> = {}): Promise<void> {
    await withStoryRepo(async (repo) => {
      const result = await redThenGreen(repo, write, [MISSING_TYPE, GOOD]);
      expect(result.code, result.output).toBe(0);
      expect(ofStep(result.steps, "dispute")).toEqual([]);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toMatch(/src\/math\.ts\(2,\d+\): error TS2304/);
    }, { ...lintFiles(WITH_MISSING_TYPE), ...files });
  }

  it("REQ-064/S-2/AC-2 the developer gets the retry when the linter refuses the story's own support file", async () => {
    await expectDeveloperRetry({ [RED_TEST_FILE]: redTestWith("four", "reader.ts"), [READER_FILE]: `${READER}${MARKER}\n` });
  });

  it("REQ-064/S-2/AC-2 the developer gets the retry when the linter refuses the story's own test file", async () => {
    await expectDeveloperRetry({ [RED_TEST_FILE]: `${RED_TEST}${MARKER}\n` });
  });

  it("REQ-064/S-2/AC-2 the developer gets the retry when each package has its own type check, whether the linter refuses the test or not", async () => {
    const workspace = workspaceFiles("export const side = 2;\n");
    await expectDeveloperRetry({ [RED_TEST_FILE]: `${RED_TEST}${MARKER}\n` }, workspace);
    await expectDeveloperRetry({ [RED_TEST_FILE]: RED_TEST }, workspace);
  });

  it("REQ-064/S-2/AC-2 the type error of another package stops the story and is named in the folder of that package", async () => {
    await withStoryRepo(async (repo) => {
      const result = await redThenGreen(repo, { [RED_TEST_FILE]: RED_TEST });
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(result.output).toContain("CHECK_OUT_OF_REACH rule CODE-001 fails out of the developer's reach: packages/core/src/math.ts:2");
    }, workspaceFiles('import { half } from "../../kernel/src/math.ts";\nexport const side: string = half(2);\n'));
  });

  it("REQ-064/S-2/AC-2 a linter's warning in the changed product code does not hold back the dispute on the tests", async () => {
    const config = eslintConfig(WITH_CODE).replace("];", `  { files: [${JSON.stringify(MATH_FILE)}], languageOptions: { parser: tseslint.parser }, rules: { "max-lines": ["warn", 1] } },\n];`);
    await withStoryRepo(async (repo) => {
      const result = await redThenGreen(repo, { [RED_TEST_FILE]: `${RED_TEST}${MARKER}\n` }, [GOOD, GOOD, GOOD]);
      expect(result.code, result.output).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(ofStep(result.steps, "defect"), result.output).toEqual([]);
      const disputes = ofStep(result.steps, "dispute");
      expect(disputes).toHaveLength(1);
      expect(String(disputes[0]?.["claim"])).toContain("the linter rejects this story's tests");
      expect(String(disputes[0]?.["claim"])).toMatch(new RegExp(`the test is right \\(${MATH_FILE}:\\d+ max-lines: `));
    }, { ...LINT_FILES, "eslint.config.js": config, "package.json": (LINT_FILES["package.json"] ?? "").replace("eslint packages/kernel/test", "eslint packages/kernel") });
  });
});
