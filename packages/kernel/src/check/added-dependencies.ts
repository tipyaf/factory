import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export interface AddedDependency {
  readonly name: string;
  readonly version: string;
  readonly isNew: boolean;
}

export type AddedResult = { readonly added: AddedDependency[] } | { readonly problem: Problem };

interface Entry {
  readonly name: string;
  readonly version: string;
}

function isMap(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The keys of `packages` in a lockfile text, or `undefined` when the text is not a lockfile. */
function packageKeys(text: string | undefined): string[] | undefined {
  if (text === undefined) return [];
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return undefined;
  }
  if (!isMap(value) || value["lockfileVersion"] === undefined) return undefined;
  const packages = value["packages"] ?? {};
  return isMap(packages) ? Object.keys(packages) : undefined;
}

/** Backticks and control characters are dropped: a lockfile key must not write Markdown of its own. */
function entry(key: string): Entry {
  const plain = key.replace(/[`\p{Cc}\p{Zl}\p{Zp}]/gu, "");
  const split = plain.indexOf("@", 1);
  return split < 0 ? { name: plain, version: "" } : { name: plain.slice(0, split), version: plain.slice(split + 1) };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The packages the lockfile `head` has and `base` lacks, new names first. */
export function addedDependencies(base: string | undefined, head: string | undefined): AddedResult {
  if (head === undefined) return { added: [] };
  const before = packageKeys(base);
  const after = packageKeys(head);
  if (before === undefined || after === undefined) {
    return { problem: problem("PR_LOCKFILE", `pnpm-lock.yaml of the ${before === undefined ? "merge base" : "branch tip"} is not a lockfile`, 1) };
  }
  const known = new Set(before);
  const names = new Set(before.map((key) => entry(key).name));
  const added = after.filter((key) => !known.has(key)).map((key) => {
    const found = entry(key);
    return { ...found, isNew: !names.has(found.name) };
  });
  added.sort((a, b) => Number(b.isNew) - Number(a.isNew) || compare(a.name, b.name) || compare(a.version, b.version));
  return { added };
}
