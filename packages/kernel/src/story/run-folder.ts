import { constants } from "node:fs";

/** macOS `O_NOFOLLOW_ANY`: refuses a link in any part of the path; `node:fs` does not export it. */
const O_NOFOLLOW_ANY = 0x20000000;

/** Whether a removal that failed with `code` may succeed once the folders are unlocked. */
export function unlockMayHelp(code: string | undefined): boolean {
  return code === "EACCES" || code === "EPERM";
}

/** The warning of a run folder that stays; never the error's message, which can hold a name chosen by the agent. */
export function removalWarning(path: string, code: string | undefined): string {
  return `warning: the run folder ${path} cannot be removed (${code ?? "unknown error"}); remove it by hand\n`;
}

/** The flags that open a folder without following a link, and without waiting on a special file. */
export function folderOpenFlags(platform: string): number {
  const noLink = platform === "darwin" ? O_NOFOLLOW_ANY : constants.O_NOFOLLOW;
  return constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NONBLOCK | noLink;
}

/**
 * The path that reaches the open folder `descriptor`, opened at `path`. Linux has no `O_NOFOLLOW_ANY`, so the walk goes
 * through the descriptor there: a folder higher in the path that became a link changes nothing.
 */
export function openFolderPath(platform: string, descriptor: number, path: string): string {
  return platform === "darwin" ? path : `/proc/self/fd/${String(descriptor)}`;
}
