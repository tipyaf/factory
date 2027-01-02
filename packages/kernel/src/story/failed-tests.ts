import { posix } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { SecretRules } from "../check/secrets.ts";
import { oneLine } from "../measure/claude-code-output.ts";
import { holdsSecret, shownText } from "../measure/shown-texts.ts";
import type { Problem } from "../spec/read.ts";
import { ownWords, type ProjectTexts } from "./green.ts";
import type { TestFileResult } from "./red.ts";

const NAMED_LIMIT = 10;

/** The results and problems of one run of the story tests or, with `impacted`, of the impacted tests. */
export interface FailedRun {
  readonly results: readonly TestFileResult[];
  readonly problems: readonly Problem[];
  readonly impacted: boolean;
}

/** The first line of a message of the runner. The whole of it is scanned before the other lines leave. */
function shownMessage(message: string, rules: SecretRules): string {
  if (holdsSecret(message, rules)) return shownText(message, rules);
  // The first row that still has a text once it is shown: a row may hold only what a reader does not see.
  for (const row of message.split(/[\n\r\u2028\u2029]/)) {
    const shown = shownText(row, rules);
    if (shown !== "") return shown;
  }
  return "";
}

/**
 * The path of a file of the report. The whole value is one path, so it is not searched for absolute paths as a free text is:
 * a relative one is shown whole, and of an absolute one the name of the file.
 */
function shownPath(file: string, rules: SecretRules): string {
  if (holdsSecret(file, rules)) return shownText(file, rules);
  const visible = stripVTControlCharacters(file).replace(/[\p{Cc}\p{Cf}]/gu, (character) => (/\s/.test(character) ? " " : ""));
  return oneLine(posix.isAbsolute(visible) ? posix.basename(visible) : visible);
}

/** What refuses the check in one file: the statuses are those of `storyTestsPass` and `impactedTestsPass`. */
function fileNames({ file, loadError, fileError, tests }: TestFileResult, impacted: boolean, rules: SecretRules): string[] {
  const path = shownPath(file, rules);
  const named: string[] = [];
  if (loadError !== undefined) named.push(`${path} could not load: ${shownMessage(loadError, rules)}`);
  if (fileError !== undefined) named.push(`${path} is reported as failed: ${shownMessage(fileError, rules)}`);
  for (const { title, status } of tests) {
    if (status === "passed" || (impacted && status === "skipped")) continue;
    const name = `${path} "${shownText(title, rules)}"`;
    named.push(status === "failed" ? name : `${name} is ${shownText(status, rules)}`);
  }
  if (named.length === 0 && !tests.some((test) => test.status === "passed")) named.push(`${path} has no passed test`);
  return named;
}

/**
 * One text per failure of the run, in the order of the results; without any, one per problem of the run, in the words of the
 * kernel alone. At most ten, then how many more. Every text of the project goes through the secret scan. Pure.
 */
export function failedTestNames({ results, problems, impacted }: FailedRun, rules: SecretRules): string[] {
  const failures = results.flatMap((result) => fileNames(result, impacted, rules));
  const project: ProjectTexts = { name: (text) => shownText(text, rules), path: (text) => shownPath(text, rules) };
  const named =
    failures.length > 0
      ? failures
      : problems.flatMap((item) => {
          const words = ownWords(item);
          // Each text of the project is shown on its own, so that no cut and no secret takes the words of the kernel away.
          return words === undefined ? [] : [words(project)];
        });
  return named.length <= NAMED_LIMIT ? named : [...named.slice(0, NAMED_LIMIT), `and ${String(named.length - NAMED_LIMIT)} more`];
}
