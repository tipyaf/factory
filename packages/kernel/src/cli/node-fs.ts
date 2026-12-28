import { lstat, readdir, readFile, stat } from "node:fs/promises";
import type { SpecFs } from "../spec/fs.ts";

/** The real file system for spec checks. */
export const nodeFs: SpecFs = {
  readText: (path) =>
    readFile(path, "utf8").then(
      (text) => text,
      () => undefined,
    ),
  list: (dir) => readdir(dir).catch(() => []),
  isDirectory: (path) =>
    stat(path).then(
      (info) => info.isDirectory(),
      () => false,
    ),
  isLink: (path) =>
    lstat(path).then(
      (info) => info.isSymbolicLink(),
      () => false,
    ),
};
