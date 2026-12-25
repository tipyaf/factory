import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FakeClaude } from "./story-repo.ts";

/** A fresh folder for the fixtures of one test, by its real path. */
export function freshFolder(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "fx-locked-")));
}

/** Makes a folder that holds the file `file`; its mode stays 0700 until `lock`. */
export function folderWithFile(path: string): string {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  writeFileSync(join(path, "file"), "kept\n");
  return path;
}

/** Gives folders a reduced mode, in the order given: the deepest first. */
export function lock(mode: number, ...paths: readonly string[]): void {
  for (const path of paths) chmodSync(path, mode);
}

export function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

/** Gives the rights back on every real folder of a tree, then removes it; a link is removed, never followed. */
export function removeLocked(path: string): void {
  unlock(path);
  rmSync(path, { recursive: true, force: true });
}

function unlock(path: string): void {
  if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory() !== true) return;
  chmodSync(path, 0o700);
  for (const name of readdirSync(path)) unlock(join(path, name));
}

/** Removes the temporary folder of every session the fake played, with the locked folders it left there. */
export async function removeSessionFolders(fake: FakeClaude): Promise<void> {
  for (const call of await fake.calls()) {
    const folder = call["claudeCodeTmpdir"];
    if (typeof folder === "string") removeLocked(folder);
  }
}
