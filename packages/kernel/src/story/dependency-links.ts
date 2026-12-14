import { isAbsolute, join, relative, sep } from "node:path";

const KEPT_DOT_ENTRIES: readonly string[] = [".bin", ".pnpm", ".modules.yaml"];

/** Whether a worktree's `node_modules` links the entry `name`: the tools' own dot folders are left out. */
export function isLinkedEntry(name: string): boolean {
  return !name.startsWith(".") || KEPT_DOT_ENTRIES.includes(name);
}

/** The worktree's path for a real path inside the main checkout `root` and outside any `node_modules`, else null. */
export function workspaceTarget(root: string, worktree: string, real: string): string | null {
  const inside = relative(root, real);
  if (inside === "" || isAbsolute(inside) || inside === ".." || inside.startsWith(`..${sep}`)) return null;
  if (inside.split(sep).includes("node_modules")) return null;
  return join(worktree, inside);
}
