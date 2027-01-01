import { fileRanOutOfTime, type TestFileResult } from "./red.ts";

/** What the kernel reads of a test runner's JSON report. */
export interface TestReport {
  readonly testResults?: readonly {
    readonly name: string;
    readonly status: string;
    readonly message?: string;
    readonly assertionResults?: readonly { readonly title?: string; readonly fullName?: string; readonly status: string; readonly failureMessages?: readonly (string | null)[] }[];
  }[];
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isOptionalList(value: unknown, isItem: (item: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(isItem));
}

/** Vitest writes `null` among the failure messages for a thrown value with no message. */
function isAssertion(value: unknown): boolean {
  return isObject(value) && typeof value["status"] === "string" && isOptionalText(value["title"]) && isOptionalText(value["fullName"]) && isOptionalList(value["failureMessages"], (item) => item === null || typeof item === "string");
}

function isEntry(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof value["name"] === "string" &&
    typeof value["status"] === "string" &&
    isOptionalText(value["message"]) &&
    isOptionalList(value["assertionResults"], isAssertion)
  );
}

function isTestReport(value: unknown): value is TestReport {
  return isObject(value) && isOptionalList(value["testResults"], isEntry);
}

/** The report of a runner's text; undefined when the text is not one. */
export function readTestReport(text: string): TestReport | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isTestReport(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Vitest writes nothing, on the file or on a test, of these causes: the gate cannot know which it was. */
const UNSAID = "the report gives no message and no cause; for example, a describe has no test, a hook inside a describe threw or ran out of time, or the worker stopped";

/** The result of one file of a report; `file` is its path relative to the worktree. Pure. */
export function fileResult(entry: NonNullable<TestReport["testResults"]>[number], file: string): TestFileResult {
  const tests = (entry.assertionResults ?? []).map(({ title, fullName, status, failureMessages = [] }) => {
    const messages = failureMessages.filter((item) => item !== null);
    return { title: title ?? fullName ?? "", status, ...(messages.length === 0 ? {} : { failureMessages: messages }) };
  });
  const message = entry.message ?? "";
  const hidden = entry.status === "failed" && tests.length > 0 && !tests.some((test) => test.status === "failed");
  if (hidden) return { file, fileError: message === "" ? UNSAID : message, tests };
  if (tests.length === 0 && entry.status === "failed" && message !== "") return { file, loadError: message, tests };
  return fileRanOutOfTime({ fileTimeout: message }) ? { file, fileTimeout: message, tests } : { file, tests };
}
