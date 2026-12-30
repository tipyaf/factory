import { createHash } from "node:crypto";

export const IDENTITY_PARTS = ["files", "base", "selection", "settings", "environment", "tools", "dependencies"] as const;
export type IdentityPart = (typeof IDENTITY_PARTS)[number];
/** One sha256 per part of what a check reads. */
export type CheckIdentity = Readonly<Record<IdentityPart, string>>;

/** The first part that differs, in the order of `IDENTITY_PARTS`. */
export function differingPart(a: CheckIdentity, b: CheckIdentity): IdentityPart | undefined {
  return IDENTITY_PARTS.find((part) => a[part] !== b[part]);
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
