import type { Envelope, ReviewFile, ReviewRecord } from "./review-shape.ts";

/** What a file is (mode and content) at four commits; null when it is not there. */
export interface FourTexts {
  readonly base: string | null;
  readonly head: string | null;
  readonly last_base: string | null;
  readonly last_head: string | null;
}

export interface CoverInput {
  /** The changed files of this head, against its merge base. */
  readonly changed: readonly ReviewFile[];
  readonly last: ReviewRecord;
  readonly texts: ReadonlyMap<string, FourTexts>;
}

export interface Cover {
  readonly changed_files: readonly ReviewFile[];
  readonly files_to_cover: readonly string[];
}

const CRITERION_TARGET = /^(REQ-\d+)\/(S-\d+)\/AC-\d+$/;

/** Whether the change touches a code file, one that it put back included: its proofs may need the dependencies. */
export const hasCode = (files: readonly ReviewFile[]): boolean => files.some((file) => file.kind === "code");

/** The kind of a review: a file that the change put back is no longer in it. */
export const reviewKind = (files: readonly ReviewFile[]): Envelope["review_kind"] =>
  hasCode(files.filter((file) => file.change !== "reverted")) ? "code" : "documents";

/** The files that the last review left out. */
function leftOut({ envelope, result, seen }: ReviewRecord): string[] {
  if (result.unfinished || !seen.finished || result.not_covered.includes("guarantees")) return [...envelope.files_to_cover];
  return [...result.not_covered, ...result.not_seen].flatMap((name) => {
    const [, request, story] = CRITERION_TARGET.exec(name) ?? [];
    const isFile = envelope.files_to_cover.includes(name);
    if (request === undefined || story === undefined || (isFile && !envelope.targets.includes(name))) return [name];
    const path = `.factory/requests/${request}/stories/${story}.md`;
    return isFile ? [name, path] : [path];
  });
}

/** The files to read again since the last record, and the changed files with those that the change put back. */
export function coverNext({ changed, last, texts }: CoverInput): Cover {
  const now = new Map(changed.map((file) => [file.path, file]));
  const before = new Map(last.envelope.changed_files.map((file) => [file.path, file]));
  const moved = changed.filter(({ path }) => {
    const text = texts.get(path);
    return text !== undefined && (text.base !== text.last_base || text.head !== text.last_head);
  });
  const putBack = [...before.values()].filter(({ path }) => {
    const text = texts.get(path);
    return text !== undefined && text.base === text.head && text.head !== text.last_head;
  });

  const cover = new Set<string>();
  const reverted: ReviewFile[] = [];
  for (const path of new Set([...moved.map((file) => file.path), ...putBack.map((file) => file.path), ...leftOut(last)])) {
    const current = now.get(path);
    const file = current ?? before.get(path);
    if (file === undefined || file.kind === "record") continue;
    cover.add(path);
    if (current === undefined) reverted.push({ path, kind: file.kind, change: "reverted" });
  }
  return { changed_files: [...changed, ...reverted], files_to_cover: [...cover] };
}
