import { findSecrets, SECRET_ALLOW_FILE, secretProblems, secretRules } from "@factory/kernel/src/check/secrets.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import type { RecordKind, RecordLine } from "./boundary.ts";

export type Origin = "checkout" | "main";

/** The path of a file as it is in the commit of the main branch. */
export function mainPath(checkout: string, mainBranch: string, file: string): string {
  return `${checkout}@origin/${mainBranch}:${file}`;
}

export function scanProblems({ path, lines, allow, env, today }: {
  readonly path: string;
  readonly lines: readonly RecordLine[];
  readonly allow: string | undefined;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly today: string;
}): Problem[] {
  const made = secretRules({ env, allowText: allow, today });
  if ("problems" in made) return [...made.problems];
  const input = (line: number, text: string) => ({ name: path, file: true, line, text });
  // A JSON escape can hide a value from the scan of the raw line: a decoded field that the line does not show is scanned too.
  const inputs = lines.flatMap(({ line, text, level, target }) => {
    const hidden = [level, target ?? ""].filter((value) => !text.includes(value));
    return [input(line, text), ...hidden.map((value) => input(line, value))];
  });
  return secretProblems(findSecrets(inputs, made.rules)).map((problem) => ({ ...problem, code: "RECORD_SECRET" }));
}

/** Whether a name that a message or the copy would hold is a secret; an allow file does not count. */
export function holdsSecret(text: string, env: Readonly<Record<string, string | undefined>>): boolean {
  const made = secretRules({ env, allowText: undefined, today: "" });
  return "problems" in made || findSecrets([{ name: "name", file: false, line: 1, text }], made.rules).length > 0;
}

/** The problems of an allow file, naming its checkout: a recorded failure keeps no path. */
export function allowProblems(problems: readonly Problem[], checkout: string, mainBranch: string): Problem[] {
  const path = mainPath(checkout, mainBranch, SECRET_ALLOW_FILE);
  return problems.map((problem) => ({ ...problem, path, message: `${checkout}: ${problem.message}` }));
}

export interface Checkout {
  readonly path: string;
  readonly project: string;
  readonly mainBranch: string;
  readonly mainCommit: string;
}

export interface SourceFile {
  readonly origin: Origin;
  readonly kind: RecordKind;
  readonly size: number;
  readonly sha256: string;
}

export interface SourceLines {
  readonly file: SourceFile & { readonly checkout: string; readonly project: string; readonly path: string };
  readonly lines: readonly RecordLine[];
}

export interface Sighting {
  readonly checkout: string;
  readonly origin: Origin;
  readonly line: number;
}

export interface CopyRecord extends Omit<RecordLine, "line"> {
  readonly project: string;
  readonly kind: RecordKind;
  readonly onMain: boolean;
  readonly sightings: readonly Sighting[];
}

export interface Content {
  readonly checkouts: readonly (Checkout & { readonly files: readonly SourceFile[] })[];
  readonly records: readonly CopyRecord[];
}

export function recordKey({ project, kind, sha256 }: { readonly project: string; readonly kind: string; readonly sha256: string }): string {
  return `${project}/${kind}/${sha256}`;
}

export function buildCopy({ checkouts, files }: { readonly checkouts: readonly Checkout[]; readonly files: readonly SourceLines[] }): Content {
  const records = new Map<string, CopyRecord & { onMain: boolean; readonly sightings: Sighting[] }>();
  const copied = checkouts.map(({ path, project, mainBranch, mainCommit }) => {
    const own = files.filter(({ file }) => file.checkout === path);
    for (const { file, lines } of own) {
      const { kind, origin } = file;
      for (const { line, ...fields } of lines) {
        const key = recordKey({ project: file.project, kind, sha256: fields.sha256 });
        const record = records.get(key) ?? { project: file.project, kind, ...fields, onMain: false, sightings: [] };
        records.set(key, record);
        record.onMain ||= origin === "main";
        if (!record.sightings.some((seen) => seen.checkout === path && seen.origin === origin)) {
          record.sightings.push({ checkout: path, origin, line });
        }
      }
    }
    const sources = own.map(({ file: { origin, kind, size, sha256 } }) => ({ origin, kind, size, sha256 }));
    return { path, project, mainBranch, mainCommit, files: sources };
  });
  return { checkouts: copied, records: [...records.values()] };
}

/** The checkouts whose copy an import keeps as it is; null when it can write none of them. */
export function brokenPaths(read: readonly { readonly path: string; readonly problems: readonly Problem[] }[]): string[] | null {
  const broken = read.filter(({ problems }) => problems.length > 0).map(({ path }) => path);
  return broken.length < read.length ? broken : null;
}

/** The content read, with what the copy holds from the checkouts that were not read. */
export function keepCheckouts(read: Content, held: Content): Content {
  const records = new Map(read.records.map((record) => [recordKey(record), record]));
  for (const record of held.records) {
    const key = recordKey(record);
    const known = records.get(key);
    records.set(
      key,
      known === undefined ? record : { ...known, onMain: known.onMain || record.onMain, sightings: [...known.sightings, ...record.sightings] },
    );
  }
  return { checkouts: [...read.checkouts, ...held.checkouts], records: [...records.values()] };
}

export function copyChange(held: readonly string[], content: Content): { added: number; removed: string[]; newEpoch: boolean } {
  const before = new Set(held);
  const after = new Set(content.records.map(recordKey));
  const removed = held.filter((key) => !after.has(key));
  return { added: [...after].filter((key) => !before.has(key)).length, removed, newEpoch: removed.length > 0 };
}
