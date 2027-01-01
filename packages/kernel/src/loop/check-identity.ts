import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, readFile, realpath, stat } from "node:fs/promises";
import { delimiter, join, resolve } from "node:path";
import { proofEnv } from "../engine/env.ts";
import { git, gitFailure, gitOk } from "../git/git.ts";
import { isHostTest } from "../story/host-tests.ts";
import { storyTestFiles } from "../story/red.ts";
import { inByteOrder, isToolCache, valueDigest, type CheckIdentity } from "../story/check-identity.ts";
import { entriesInside, linkTargetsInside, listInside, removeInside, type Listed } from "./inside.ts";
import type { StoryContext } from "./story-context.ts";
import { impactedSelection, storyTestSources } from "./story-tests.ts";
import { isEntry } from "./util.ts";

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

/** The mode of a submodule in the index. */
const SUBMODULE = "160000 ";

/** The folders the index holds as submodules; git sees one as deleted when its folder is gone. */
async function submoduleFolders(worktree: string): Promise<Set<string>> {
  const entries = await listedByGit(["ls-files", "--stage", "-z"], worktree);
  return new Set(entries.filter((entry) => entry.startsWith(SUBMODULE)).map((entry) => entry.slice(entry.indexOf("\t") + 1)));
}

/**
 * Removes the tool caches, then the empty folders that are no submodule; `false` when a cache may be left, whole or in
 * part, or when git cannot list the submodules, and then no empty folder is removed. Never throws.
 */
export async function removeToolCaches(worktree: string): Promise<boolean> {
  const entries = await worktreeEntries(worktree).catch(() => undefined);
  if (entries === undefined) return false;
  // A folder that cannot be opened may hold a cache.
  let whole = !entries.some((entry) => entry.kind === "closed");
  const left: Listed[] = [];
  for (const entry of entries) {
    if (!isCacheEntry(entry)) left.push(entry);
    else if (!(await removed(worktree, entry.path))) {
      whole = false;
      left.push(entry);
    }
  }
  const submodules = await submoduleFolders(worktree).catch(() => undefined);
  if (submodules === undefined) return false;
  const held = new Map<string, number>();
  for (const { path } of left) held.set(parentOf(path), (held.get(parentOf(path)) ?? 0) + 1);
  // In reverse byte order a folder comes after all it holds.
  // A submodule's folder is left, so it is counted as held by its parents.
  const folders = inByteOrder(left.filter((entry) => entry.kind === "folder" && !isToolCache(entry.path) && !submodules.has(entry.path)).map((entry) => entry.path)).reverse();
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
    const entries = await entriesInside(worktree, batch);
    const targets = await linkTargetsInside(worktree, batch);
    for (const [index, entry] of entries.entries()) {
      const path = batch[index];
      const target = targets[index];
      if (entry.kind === "file") hash.update(JSON.stringify([path, "file", entry.mode & 0o111, entry.bytes.length])).update(entry.bytes);
      else if (entry.kind === "link" && target !== undefined) hash.update(JSON.stringify([path, "link", target.toString("base64")]));
      else return undefined;
    }
  }
  return hash.digest("hex");
}

const integrationRef = (context: StoryContext): string => `refs/heads/${context.names.integrationBranch}`;

const mergeBase = (context: StoryContext): Promise<string> => gitOk(["merge-base", "HEAD", integrationRef(context)], context.names.worktree);

async function basePart(context: StoryContext): Promise<string> {
  const tip = await gitOk(["rev-parse", "--verify", `${integrationRef(context)}^{commit}`], context.names.worktree);
  return valueDigest([tip, await mergeBase(context)]);
}

/** The paths git lists with `-z`; throws when it fails, so that a list is never taken for empty. */
async function listedByGit(args: readonly string[], cwd: string): Promise<string[]> {
  const listed = await git(args, cwd);
  if (listed.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${gitFailure(listed)}`);
  return listed.stdout.split("\0").filter((path) => path !== "");
}

/** The files that differ from the merge base, the same before and after a commit of them; a move is both its paths. */
async function changedSinceBase(context: StoryContext): Promise<string[]> {
  const worktree = context.names.worktree;
  const tracked = await listedByGit(["diff", "--name-only", "--no-renames", "-z", await mergeBase(context)], worktree);
  const untracked = await listedByGit(["ls-files", "--others", "--exclude-standard", "-z"], worktree);
  return inByteOrder([...new Set([...tracked, ...untracked])]);
}

async function selectionPart(context: StoryContext): Promise<string> {
  const worktree = context.names.worktree;
  const changed = await changedSinceBase(context);
  const naming = Object.keys(await storyTestSources(context, worktree));
  const tests: string[] = [];
  for (const path of storyTestFiles({ naming, changed, testDir: `${context.componentPath}/test` })) {
    if (!isHostTest(path, context.componentPath) && (await isEntry(join(worktree, path)))) tests.push(path);
  }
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
