/** A coverage problem (CODE-002): a stable code, a message, and the file when there is one. */
export interface CoverageProblem {
  readonly code: "AC_UNTESTED" | "AC_OVER_BUDGET" | "TEST_UNKNOWN_AC";
  readonly message: string;
  readonly file?: string;
}

export interface CoverageStory {
  readonly id: string;
  readonly criteria: readonly string[];
  readonly budget: number;
}

export interface TestTitle {
  readonly file: string;
  readonly title: string;
}

const CALL = /\b(?:it|test)\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)/g;
const AC_PREFIX = /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/;

/**
 * Titles of the `it(` and `test(` calls whose first argument is a string literal, or a template
 * literal with interpolations whose text before the first `${` starts with a full AC ID.
 */
export function testTitles(source: string): string[] {
  const titles: string[] = [];
  for (const match of source.matchAll(CALL)) {
    const title = match[1] ?? match[2] ?? match[3];
    if (title === undefined) continue;
    const interpolation = match[3] === undefined ? -1 : title.indexOf("${");
    if (interpolation === -1 || AC_PREFIX.test(title.slice(0, interpolation))) titles.push(title);
  }
  return titles;
}

function names(title: string, ac: string): boolean {
  if (!title.startsWith(ac)) return false;
  const next = title.charAt(ac.length);
  return !(next >= "0" && next <= "9");
}

export function checkCoverage(input: {
  readonly stories: readonly CoverageStory[];
  readonly titles: readonly TestTitle[];
}): CoverageProblem[] {
  const problems: CoverageProblem[] = [];
  for (const story of input.stories) {
    for (const ac of story.criteria) {
      const count = input.titles.filter((t) => names(t.title, ac)).length;
      if (count === 0) {
        problems.push({ code: "AC_UNTESTED", message: `${ac} is named by no test title` });
      } else if (count > story.budget) {
        problems.push({
          code: "AC_OVER_BUDGET",
          message: `${ac} is named by ${String(count)} test titles, over the budget of ${String(story.budget)}`,
        });
      }
    }
  }
  for (const { file, title } of input.titles) {
    const match = AC_PREFIX.exec(title);
    const story = input.stories.find((s) => s.id === match?.[1]);
    if (match === null || story === undefined) continue;
    if (!story.criteria.some((ac) => names(title, ac))) {
      problems.push({
        code: "TEST_UNKNOWN_AC",
        message: `test title "${title}" names an AC that is not a criterion of ${story.id}`,
        file,
      });
    }
  }
  return problems;
}
