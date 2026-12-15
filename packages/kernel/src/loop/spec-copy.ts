import { randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { fingerprintText } from "../gate/fingerprint.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { SPEC_WRITER_POLICY, type StagePolicy } from "../story/spec-stage.ts";
import type { StagedFile } from "./spec-stage.ts";

const UNSAFE = "is not a regular file of the request folder (link, hard link or other)";

export interface CopyInput {
  readonly root: string;
  readonly request: string;
  /** The staged files to copy; `path` is relative to the repository. */
  readonly files: readonly StagedFile[];
  /** The fingerprint of the main checkout's `request.md` when the run began. */
  readonly started: string;
  readonly policy?: StagePolicy;
}

export interface Copied {
  readonly copied: readonly string[];
  readonly problems: readonly Problem[];
}

function failure(code: string, message: string, path: string): Problem {
  return { ...problem(code, message, 1), path };
}

interface Checked {
  readonly named: Set<string>;
  /** The folders to create, from the request folder down. */
  readonly missing: string[];
}

/** The destinations are regular files, in folders that are the request folder's own; the folders not there yet are listed. */
async function checkDestinations(root: string, request: string, paths: readonly string[]): Promise<Checked> {
  const base = join(root, ".factory", "requests", request);
  const realBase = await realpath(base).catch(() => base);
  const realRoot = await realpath(root).catch(() => root);
  const named = new Set<string>();
  const missing: string[] = [];
  const baseInfo = await lstat(base).catch(() => undefined);
  if (baseInfo === undefined || !baseInfo.isDirectory() || !realBase.startsWith(`${realRoot}${sep}`)) {
    named.add(relative(root, base).split(sep).join("/"));
    return { named, missing };
  }
  for (const path of paths) {
    const parts = relative(base, join(root, path)).split(sep);
    let current = base;
    let settled = false;
    for (const part of parts.slice(0, -1)) {
      current = join(current, part);
      const info = await lstat(current).catch(() => undefined);
      if (info === undefined) {
        if (!missing.includes(current)) missing.push(current);
        continue;
      }
      if (missing.length > 0 && missing.includes(dirname(current))) continue;
      const real = await realpath(current).catch(() => "");
      if (!info.isDirectory() || !real.startsWith(`${realBase}${sep}`)) {
        named.add(relative(root, current).split(sep).join("/"));
        settled = true;
        break;
      }
    }
    if (settled) continue;
    const info = await lstat(join(root, path)).catch(() => undefined);
    if (info !== undefined && (!info.isFile() || info.nlink > 1)) named.add(path);
  }
  return { named, missing };
}

/** Each missing folder one level at a time, never recursive: an entry that appeared meanwhile is `EEXIST` and is not followed. */
async function createFolders(root: string, folders: readonly string[]): Promise<string | undefined> {
  const created: string[] = [];
  for (const folder of folders) {
    try {
      await mkdir(folder);
      created.push(folder);
    } catch (error) {
      for (const done of created.reverse()) await rmdir(done).catch(() => undefined);
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return relative(root, folder).split(sep).join("/");
      throw error;
    }
  }
  return undefined;
}

/** Every temporary file is created before any rename, so a failure while creating them leaves the main checkout as it was. */
async function writeFiles(root: string, files: readonly StagedFile[]): Promise<void> {
  const pending: { temporary: string; destination: string }[] = [];
  try {
    for (const file of files) {
      const destination = join(root, file.path);
      const temporary = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.tmp`);
      await writeFile(temporary, file.bytes, { flag: "wx" });
      pending.push({ temporary, destination });
    }
  } catch (error) {
    await Promise.all(pending.map((item) => rm(item.temporary, { force: true })));
    throw error;
  }
  for (const item of pending) await rename(item.temporary, item.destination);
}

/** REQ-028/S-5 steps 7 and 8 under an agent's policy: the guards on the request and the destinations, then the copy by rename, uncommitted. */
export async function copyStaged(input: CopyInput): Promise<Copied> {
  const policy = input.policy ?? SPEC_WRITER_POLICY;
  const unsafe = `${policy.code}_COPY_UNSAFE`;
  const none = (problems: readonly Problem[]): Copied => ({ copied: [], problems });
  const requestPath = `.factory/requests/${input.request}/request.md`;
  const now = await nodeFs.readText(join(input.root, requestPath));
  if (now === undefined || fingerprintText(now) !== input.started) {
    return none([failure(`${policy.code}_REQUEST_CHANGED`, `request.md of ${input.request} changed in the main checkout while the ${policy.label} ran; nothing was copied`, requestPath)]);
  }
  const checked = await checkDestinations(input.root, input.request, input.files.map((file) => file.path));
  if (checked.named.size > 0) return none([...checked.named].map((name) => failure(unsafe, `${name} ${UNSAFE}`, name)));
  const appeared = await createFolders(input.root, checked.missing);
  if (appeared !== undefined) return none([failure(unsafe, `${appeared} ${UNSAFE}`, appeared)]);
  await writeFiles(input.root, input.files);
  return { copied: input.files.map((file) => file.path), problems: [] };
}
