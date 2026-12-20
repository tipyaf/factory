import { describe, expect, it } from "vitest";
import { platformProblems, wrapperNames } from "../../../../../scripts/test-platform.ts";

const LIST = "scripts/macos-integration-tests.txt";

const modules: Readonly<Record<string, string>> = {
  "a.ts": "export async function withStoryRepo<T>(fn) {\n  return fn;\n}\nexport function plain() { return 1; }\n",
  "b.ts":
    "export async function withRunRepo(fn) {\n  await withStoryRepo(async (repo) => {});\n}\nexport const MATH = 2;\n",
  "c.ts":
    "export function withDeepRepo(fn) {\n  return withRunRepo(fn);\n}\n/** a comment */\nexport function other() { return 3; }\n",
};

const wrappers = [
  { name: "withDeepRepo", module: "c.ts" },
  { name: "withRunRepo", module: "b.ts" },
];

describe("wrapperNames", () => {
  it("REQ-049/S-6/AC-1 finds the wrappers of withStoryRepo, directly and through another wrapper, sorted by name", () => {
    expect(wrapperNames(modules)).toEqual(wrappers);
  });

  it("REQ-049/S-6/AC-1 finds a wrapper whose wrapper is defined in a later module, and an arrow const", () => {
    const own: Readonly<Record<string, string>> = {
      "a-outer.ts": "export const withOuterRepo = async (fn) => {\n  await withInnerRepo(fn);\n};\n",
      "z-inner.ts": "export async function withInnerRepo(fn) {\n  await withStoryRepo(fn);\n}\n",
    };
    expect(wrapperNames(own)).toEqual([
      { name: "withInnerRepo", module: "z-inner.ts" },
      { name: "withOuterRepo", module: "a-outer.ts" },
    ]);
  });

  it("REQ-049/S-6/AC-1 rejects a function whose body ends before a call, a definition and a non-exported function", () => {
    const own: Readonly<Record<string, string>> = {
      "d.ts":
        "export function early() { return 1; }\nconst later = withStoryRepo(async () => {});\n" +
        "export async function withStoryRepo<T>(fn) {\n  return fn;\n}\n" +
        "function hidden() {\n  return withStoryRepo(async () => {});\n}\n",
      "e.ts": "export function quiet() { return 2; }\n/** a comment */\nexport const NOTE = 'withStoryRepo';\n",
    };
    expect(wrapperNames(own)).toEqual([]);
  });

  it("REQ-049/S-6/AC-1 finds a generic arrow const wrapper, with a type parameter list before its parameters", () => {
    const own: Readonly<Record<string, string>> = {
      "f.ts":
        "export const withGenericRepo = async <T>(fn: () => Promise<T>): Promise<T> => {\n  return withStoryRepo(fn);\n};\n",
      "g.ts": "export const withCommaRepo = <T,>(fn: () => Promise<T>) => {\n  return withGenericRepo(fn);\n};\n",
    };
    expect(wrapperNames(own)).toEqual([
      { name: "withCommaRepo", module: "g.ts" },
      { name: "withGenericRepo", module: "f.ts" },
    ]);
  });
});

describe("platformProblems wrappers", () => {
  const texts: Readonly<Record<string, string>> = {
    "a.test.ts": "it('runs', async () => {\n  await withDeepRepo(async (repo) => {});\n});\n",
    "b.test.ts": "it('runs', async () => {\n  await withRunRepo(async (repo) => {});\n});\n",
    "c.test.ts": "await withDeepRepo(async (repo) => {});\nexpectPlatformRefusal(result);\n",
    "d.test.ts": "it('adds', () => {\n  expect(plain()).toBe(1);\n});\n",
  };
  const files = Object.keys(texts);
  const read = (file: string): string => texts[file] ?? "";
  const runRepoProblem = `needs macOS (withRunRepo\\() but is not in ${LIST}: b.test.ts`;

  it("REQ-049/S-6/AC-2 reports a file that calls a wrapper, a file with a marker once, and none once listed", () => {
    expect([...platformProblems(files, [], read, wrappers)].sort()).toEqual(
      [`needs macOS (withDeepRepo( from c.ts) but is not in ${LIST}: a.test.ts`, runRepoProblem].sort(),
    );
    expect(platformProblems(files, ["a.test.ts"], read, wrappers)).toEqual([runRepoProblem]);
  });

  it("REQ-049/S-6/AC-2 names the first wrapper in name order when a file calls two", () => {
    const own: Readonly<Record<string, string>> = {
      "e.test.ts": "await withZedRepo(async () => {});\nawait withAlphaRepo(async () => {});\n",
    };
    const two = [
      { name: "withAlphaRepo", module: "alpha.ts" },
      { name: "withZedRepo", module: "zed.ts" },
    ];
    expect(platformProblems(Object.keys(own), [], (file) => own[file] ?? "", two)).toEqual([
      `needs macOS (withAlphaRepo( from alpha.ts) but is not in ${LIST}: e.test.ts`,
    ]);
  });
});
