/** What the kernel reads of a test runner's JSON report. */
export interface TestReport {
  readonly testResults?: readonly {
    readonly name: string;
    readonly status: string;
    readonly message?: string;
    readonly assertionResults?: readonly { readonly title?: string; readonly fullName?: string; readonly status: string }[];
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

function isAssertion(value: unknown): boolean {
  return isObject(value) && typeof value["status"] === "string" && isOptionalText(value["title"]) && isOptionalText(value["fullName"]);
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
