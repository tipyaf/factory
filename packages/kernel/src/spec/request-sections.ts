import { findSection } from "./common.ts";
import { parseSpecText } from "./read.ts";

/** The body of the `##` section of each heading in `request.md`, trimmed; `undefined` for a heading that is not there. Pure. */
export function requestSections(requestText: string, headings: readonly string[]): (string | undefined)[] {
  const read = parseSpecText(requestText);
  if (!read.ok) return headings.map(() => undefined);
  return headings.map((heading) => findSection(read.file, heading)?.lines.join("\n").trim());
}

/** How many `##` headings of `request.md` have this text. Pure. */
export function countSectionHeadings(requestText: string, heading: string): number {
  const read = parseSpecText(requestText);
  if (!read.ok) return 0;
  return read.file.headings.filter((item) => item.level === 2 && item.text === heading).length;
}
