import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { proofEnv } from "../engine/env.ts";
import { gitOk } from "../git/git.ts";
import { inByteOrder, isToolCache, valueDigest, type CheckIdentity } from "../story/check-identity.ts";
import { entriesInside, listInside, removeInside, type Listed } from "./inside.ts";
import type { StoryContext } from "./story-context.ts";
import { impactedSelection, storyChangedFiles, storyTestPaths } from "./story-tests.ts";

/** How many files are held in memory at once. */
const BATCH = 200;

/** Git's own entry at the root of the worktree. */
const DOT_GIT = ".git";

const isCacheEntry = ({ path, kind }: Listed): boolean => kind !== "file" && kind !== "other" && isToolCache(path);

/** Every entry of the worktree but `.git`; a tool cache is listed, never entered. */
async function worktreeEntries(worktree: string): Promise<Listed[]> {
  const listed = await listInside(worktree, (path) => path !== DOT_GIT && !isToolCache(path));
  return listed.filter((entry) => entry.path !== DOT_GIT);
}

const removed = (worktree: string, path: string): Promise<boolean> => removeInside(worktree, path).then(() => true, () => false);

const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Removes the tool caches, then the empty folders; `false` when a cache could not be removed whole. Never throws. */
export async function removeToolCaches(worktree: string): Promise<boolean> {
  const entries = await worktreeEntries(worktree).catch(() => undefined);
  if (entries === undefined) return false;
  let whole = true;
  const left: Listed[] = [];
  for (const entry of entries) {
    if (!isCacheEntry(entry)) left.push(entry);
    else if (!(await removed(worktree, entry.path))) {
      whole = false;
      left.push(entry);
    }
  }
  const held = new Map<string, number>();
  for (const { path } of left) held.set(parentOf(path), (held.get(parentOf(path)) ?? 0) + 1);
  // In reverse byte order a folder comes after all it holds.
  const folders = inByteOrder(left.filter((entry) => entry.kind === "folder" && !isToolCache(entry.path)).map((entry) => entry.path)).reverse();
  for (const path of folders) {
    if (!held.has(path) && (await removed(worktree, path))) {
      const parent = parentOf(path);
      const others = (held.get(parent) ?? 1) - 1;
      if (others === 0) held.delete(parent);
      else held.set(parent, others);
    }
  }
  return whole;
}

async function filesPart(worktree: string): Promise<string | undefined> {
  const entries = await worktreeEntries(worktree);
  if (entries.some((entry) => entry.kind === "closed" || entry.kind === "other")) return undefined;
  const paths = inByteOrder(entries.filter((entry) => entry.kind !== "folder").map((entry) => entry.path));
  const hash = createHash("sha256");
  for (let from = 0; from < paths.length; from += BATCH) {
    const batch = paths.slice(from, from + BATCH);
    for (const [index, entry] of (await entriesInside(worktree, batch)).entries()) {
      const path = batch[index];
      if (entry.kind === "file") hash.update(JSON.stringify([path, "file", (entry.mode & 0o111) !== 0, entry.bytes.length])).update(entry.bytes);
      else if (entry.kind === "link") hash.update(JSON.stringify([path, "link", entry.target]));
      else return undefined;
    }
  }
  return hash.digest("hex");
}

async function basePart(context: StoryContext): Promise<string> {
  const { worktree, integrationBranch } = context.names;
  const ref = `refs/heads/${integrationBranch}`;
  const tip = await gitOk(["rev-parse", "--verify", `${ref}^{commit}`], worktree);
  return valueDigest([tip, await gitOk(["merge-base", "HEAD", ref], worktree)]);
}

async function selectionPart(context: StoryContext): Promise<string> {
  const worktree = context.names.worktree;
  const changed = inByteOrder([...new Set(await storyChangedFiles(context, worktree))]);
  const tests = await storyTestPaths(context, worktree);
  return valueDigest([changed, tests, await impactedSelection(context.componentPath, worktree, changed, tests)]);
}

/** The bytes of a file in base64, `null` when it does not exist. */
async function bytesOf(path: string): Promise<string | null> {
  try {
    return (await readFile(path)).toString("base64");
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

const filesDigest = async (paths: readonly string[]): Promise<string> => valueDigest(await Promise.all(paths.map(async (path) => [path, await bytesOf(path)])));

async function settingsPart(context: StoryContext): Promise<string> {
  const { root } = context;
  const factory = join(root, ".factory");
  const profile = Object.values(context.config.components).find((item) => item.path === context.componentPath)?.profile;
  const shared = await gitOk(["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  return filesDigest([
    join(root, context.storyPath),
    join(factory, "project.yaml"),
    ...(profile === undefined ? [] : [join(factory, profile)]),
    ...context.rules.map((id) => join(factory, "rules", `${id}.md`)),
    ...["config", "info/attributes", "info/exclude"].map((name) => join(shared, name)),
  ]);
}

function environmentPart(): string {
  const env = proofEnv(process.env);
  return valueDigest(inByteOrder(Object.keys(env)).map((name) => [name, env[name]]));
}

async function programOnPath(name: string, cwd: string): Promise<string> {
  for (const folder of (process.env["PATH"] ?? "").split(delimiter)) {
    const path = resolve(cwd, folder, name);
    const runs = await access(path, constants.X_OK).then(async () => (await stat(path)).isFile(), () => false);
    if (runs) return path;
  }
  throw new Error(`${name} is not on PATH`);
}

async function toolsPart(worktree: string): Promise<string> {
  const programs = [process.execPath, await programOnPath("pnpm", worktree), await programOnPath("git", worktree)];
  return valueDigest(
    await Promise.all(
      programs.map(async (program) => {
        const path = await realpath(program);
        const info = await stat(path, { bigint: true });
        return [path, String(info.size), String(info.mtimeNs)];
      }),
    ),
  );
}

/** The identity of all a check reads; `undefined` when a part cannot be read, and nothing is ever equal to it. */
export async function checkIdentity(context: StoryContext): Promise<CheckIdentity | undefined> {
  const { root, names } = context;
  try {
    if (!(await removeToolCaches(names.worktree))) return undefined;
    const files = await filesPart(names.worktree);
    if (files === undefined) return undefined;
    return {
      files,
      base: await basePart(context),
      selection: await selectionPart(context),
      settings: await settingsPart(context),
      environment: environmentPart(),
      tools: await toolsPart(names.worktree),
      dependencies: await filesDigest(["node_modules/.pnpm/lock.yaml", "node_modules/.modules.yaml"].map((path) => join(root, path))),
    };
  } catch {
    return undefined;
  }
}
