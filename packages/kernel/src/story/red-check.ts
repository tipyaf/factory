import { isAbsolute } from "node:path";
import { STORY_TARGET } from "../gate/required-items.ts";

/** What `fx red-check` reads from its command line (REQ-050/S-1). Pure. */
export type RedCheckArgs = { readonly ok: true; readonly target: string; readonly root: string; readonly stopHook: boolean } | { readonly ok: false };

export const RED_CHECK_USAGE = "usage: fx red-check <REQ-nnn/S-n> --root <main checkout> [--stop-hook]\n";

/** The target, the absolute `--root` and the `--stop-hook` flag; anything else is a usage error. */
export function parseRedCheckArgs(args: readonly string[]): RedCheckArgs {
  let target: string | undefined;
  let root: string | undefined;
  let stopHook = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--stop-hook") stopHook = true;
    else if (arg === "--root") {
      index += 1;
      root = args[index];
    } else if (arg.startsWith("--") || target !== undefined) return { ok: false };
    else target = arg;
  }
  if (target === undefined || !STORY_TARGET.test(target) || root === undefined || !isAbsolute(root)) return { ok: false };
  return { ok: true, target, root, stopHook };
}

/** Whether the hook input of Claude Code asks for the check: JSON that is not a continued stop. */
export function stopHookWantsCheck(input: string): boolean {
  try {
    const parsed: unknown = JSON.parse(input);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    return (parsed as Record<string, unknown>)["stop_hook_active"] !== true;
  } catch {
    return false;
  }
}

/** One word of a command line for `sh`, in single quotes. */
export function shellQuote(word: string): string {
  return `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The Stop hook command line of a red run; undefined when `target` is not a story target. */
export function stopHookCommand(input: { readonly node: string; readonly main: string; readonly target: string; readonly root: string }): string | undefined {
  if (!STORY_TARGET.test(input.target)) return undefined;
  return [input.node, input.main, "red-check", input.target, "--root", input.root, "--stop-hook"].map(shellQuote).join(" ");
}
