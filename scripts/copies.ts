import { readAcceptedList } from "../packages/kernel/src/check/accepted.ts";

const FORM = ".jscpd-baseline.json";

export type CopiesResult =
  | { readonly problem: string }
  | { readonly added: readonly string[]; readonly stale: readonly string[]; readonly known: number };

/** The fingerprints of `fresh` that `committed` does not hold as often, and those it holds too often. Pure. */
export function compareCopies(committed: string | undefined, fresh: string): CopiesResult {
  if (committed === undefined) return { problem: "the list is missing" };
  const [known, found] = [readAcceptedList(FORM, committed), readAcceptedList(FORM, fresh)];
  if (known === undefined || found === undefined) return { problem: `the ${known === undefined ? "committed" : "new"} list does not have the form of jscpd` };
  const more = (left: ReadonlyMap<string, number>, right: ReadonlyMap<string, number>): string[] =>
    [...left].filter(([entry, count]) => count > (right.get(entry) ?? 0)).map(([entry]) => entry).sort();
  return { added: more(found, known), stale: more(known, found), known: known.size };
}
