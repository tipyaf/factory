import { createHash } from "node:crypto";

export const IDENTITY_PARTS = ["files", "base", "selection", "settings", "environment", "tools", "dependencies"] as const;
export type IdentityPart = (typeof IDENTITY_PARTS)[number];
/** One sha256 per part of what a check reads. */
export type CheckIdentity = Readonly<Record<IdentityPart, string>>;

/** The first part that differs, in the order of `IDENTITY_PARTS`. */
export function differingPart(a: CheckIdentity, b: CheckIdentity): IdentityPart | undefined {
  return IDENTITY_PARTS.find((part) => a[part] !== b[part]);
}

/** The identity a run read from its start to its end; `undefined` when it changed or cannot be told. */
export function unchangedIdentity(before: CheckIdentity | undefined, after: CheckIdentity | undefined): CheckIdentity | undefined {
  if (before === undefined || after === undefined) return undefined;
  return differingPart(before, after) === undefined ? after : undefined;
}

/** Whether the landing used the kept checks, and if not why. */
export type CheckReuse =
  | { readonly reused: true; readonly checked_at: string; readonly identity: string }
  | { readonly reused: false; readonly differs: IdentityPart | "none_kept" | "unreadable" };

export function checkReuse(kept: { readonly checkedAt: string; readonly identity: CheckIdentity } | undefined, now: CheckIdentity | undefined): CheckReuse {
  if (kept === undefined) return { reused: false, differs: "none_kept" };
  if (now === undefined) return { reused: false, differs: "unreadable" };
  const differs = differingPart(kept.identity, now);
  return differs === undefined ? { reused: true, checked_at: kept.checkedAt, identity: identityDigest(now) } : { reused: false, differs };
}

/** The output of the kept red run, when it ran the same test files on the same content. */
export function keptRedOutput(kept: { readonly identity: CheckIdentity; readonly files: readonly string[]; readonly output: string }, files: readonly string[], now: CheckIdentity | undefined): string | undefined {
  const sameFiles = kept.files.length === files.length && kept.files.every((file, index) => file === files[index]);
  return sameFiles && unchangedIdentity(kept.identity, now) !== undefined ? kept.output : undefined;
}

/** One sha256 of a value that JSON can write. */
export function valueDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function identityDigest(identity: CheckIdentity): string {
  return valueDigest(IDENTITY_PARTS.map((part) => identity[part]));
}

const CACHE_NAMES: readonly string[] = [".vite", ".vite-temp", ".vitest", ".vitest-cache"];

/** Whether a folder or a link at `path`, relative to the worktree, is a cache that every test run changes. */
export function isToolCache(path: string): boolean {
  const parts = path.split("/");
  return path === ".vitest" || (parts.at(-2) === "node_modules" && CACHE_NAMES.includes(parts.at(-1) ?? ""));
}

/** `paths` in the order of their bytes. */
export function inByteOrder(paths: readonly string[]): string[] {
  return [...paths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
