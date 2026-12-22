import { constants, promises, type Stats } from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
  type CommitStatus,
  type EntryType,
  openedProblems,
  statusRequest,
  type StatusProblem,
  type StatusRepo,
  tokenProblems,
  type TokenEntry,
  type TokenExpected,
} from "../check/box-status.ts";

export type OpenFn = (path: string, flags: number) => Promise<FileHandle>;

export type ReadTokenResult =
  | { readonly token: string; readonly problems?: undefined }
  | { readonly problems: readonly StatusProblem[] };

const TOKEN_LINE = /^github_pat_[A-Za-z0-9_]{22,255}$/;
const MAX_READ = 512;

function typeOf(stats: Stats): EntryType {
  if (stats.isSymbolicLink()) return "link";
  if (stats.isDirectory()) return "dir";
  if (stats.isFile()) return "file";
  return "other";
}

function errorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  return typeof code === "string" ? code : "unknown";
}

function unreadable(path: string, error: unknown): ReadTokenResult {
  return { problems: [{ code: "BOX_TOKEN_UNREADABLE", message: `${path} cannot be opened: ${errorCode(error)}` }] };
}

/** The paths from `from` down to `path`. */
function chain(path: string, from: string): readonly string[] {
  const paths = [from];
  let current = from;
  for (const part of relative(from, path).split(sep).filter((segment) => segment !== "")) {
    current = join(current, part);
    paths.push(current);
  }
  return paths;
}

/** The `lstat` facts from `from` to `path`, stopping at the first missing entry. */
async function lstatFacts(path: string, from: string): Promise<{ facts: TokenEntry[]; last: Stats | null }> {
  const facts: TokenEntry[] = [];
  let last: Stats | null = null;
  for (const entry of chain(path, from)) {
    try {
      const stats = await promises.lstat(entry);
      last = stats;
      facts.push({
        path: entry,
        type: typeOf(stats),
        uid: stats.uid,
        gid: stats.gid,
        mode: stats.mode & 0o7777,
        nlink: stats.nlink,
      });
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      facts.push({ path: entry, type: "missing", uid: 0, gid: 0, mode: 0, nlink: 0 });
      return { facts, last: null };
    }
  }
  return { facts, last };
}

/** Reads the status token at `path`, checking every entry from `from`; no problem message holds any content. */
export async function readStatusToken(
  path: string,
  from: string,
  expected: TokenExpected,
  open: OpenFn = promises.open,
): Promise<ReadTokenResult> {
  let gathered: { facts: TokenEntry[]; last: Stats | null };
  try {
    gathered = await lstatFacts(path, from);
  } catch (error) {
    return unreadable(path, error);
  }
  const found = tokenProblems(gathered.facts, expected);
  if (found.length > 0 || gathered.last === null) return { problems: found };
  const checked = { path, dev: gathered.last.dev, ino: gathered.last.ino, type: "file" as const };
  let handle: FileHandle | null = null;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stats = await handle.stat();
    const changed = openedProblems(checked, {
      dev: stats.dev,
      ino: stats.ino,
      type: typeOf(stats),
      nlink: stats.nlink,
    });
    if (changed.length > 0) return { problems: changed };
    const buffer = Buffer.alloc(MAX_READ);
    const { bytesRead } = await handle.read(buffer, 0, MAX_READ, 0);
    const text = buffer.toString("utf8", 0, bytesRead);
    const token = text.endsWith("\n") ? text.slice(0, -1) : text;
    if (!TOKEN_LINE.test(token)) {
      return {
        problems: [{ code: "BOX_TOKEN_INVALID", message: "the status token is not one fine-grained personal access token line" }],
      };
    }
    return { token };
  } catch (error) {
    return unreadable(path, error);
  } finally {
    if (handle !== null) await handle.close().catch(() => undefined);
  }
}

export type PostResult = { readonly ok: true; readonly problems?: undefined } | { readonly problems: readonly StatusProblem[] };

/** Posts `status` once; the answer's body is never read into a message. */
export async function postStatus(
  repo: StatusRepo,
  sha: string,
  status: CommitStatus,
  token: string,
  fetchFn: typeof fetch,
): Promise<PostResult> {
  const request = statusRequest(repo, sha, status, token);
  if (request.problems !== undefined) return { problems: request.problems };
  let code: number;
  try {
    code = (await fetchFn(request.url, request.init)).status;
  } catch {
    return { problems: [{ code: "BOX_STATUS_POST", message: "the status API could not be reached" }] };
  }
  if (code >= 200 && code < 300) return { ok: true };
  return { problems: [{ code: "BOX_STATUS_POST", message: `the status API answered ${String(code)}` }] };
}
