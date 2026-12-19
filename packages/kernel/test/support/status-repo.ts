import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gate, step } from "./status-facts.ts";
import { commitOnto, setBranch } from "./state-branch.ts";
import { git, STEPS } from "./story-repo.ts";

export const GATES = ".factory/state/gates.jsonl";
export const RUNS = ".factory/state/runs.jsonl";

/** Fixture requests, standing for the cases of REQ-044/S-4's AC-1 (REQ-010 is reserved for fixtures). */
export const SPECIFIED = "REQ-910"; // passing specs gate records only, no integration branch
export const MERGED = "REQ-010"; // both stories landed on main
export const LOCAL = "REQ-911"; // a `started` record on the local `fx/REQ-911/integration`
export const CLONED = "REQ-912"; // a `started` record only on the second clone's `fx/REQ-912/integration`

export const LOCAL_BRANCH = `fx/${LOCAL}/integration`;
export const CLONED_BRANCH = `fx/${CLONED}/integration`;

export const T_GATE = "2026-12-10T09:00:00.000Z";
export const T_LANDED = "2026-12-10T11:00:00.000Z";
export const T_STARTED = "2026-12-10T12:00:00.000Z";

/** The W2 lots of the plan, in plan order, each with one request; the plan also holds a W1 lot with no request first. */
export const W2_LOTS: readonly (readonly [string, string])[] = [
  ["2.1", SPECIFIED],
  ["2.2", MERGED],
  ["2.3", LOCAL],
  ["2.4", CLONED],
];

const STORIES: Readonly<Record<string, readonly string[]>> = {
  [SPECIFIED]: ["S-1"],
  [MERGED]: ["S-1", "S-2"],
  [LOCAL]: ["S-1", "S-2"],
  [CLONED]: ["S-1"],
};

export function line(record: object): string {
  return `${JSON.stringify(record)}\n`;
}

/** The step records of `main`: both stories of the merged request landed. */
export const MAIN_STEPS = line(step(T_LANDED, `${MERGED}/S-1`, "landed")) + line(step(T_LANDED, `${MERGED}/S-2`, "landed"));

function plan(): string {
  const lots = [
    ['  - id: "1.1"', "    wave: W1", "    requests: []", '    summary: "A W1 lot not written yet"'],
    ...W2_LOTS.map(([id, request]) => [`  - id: "${id}"`, "    wave: W2", `    requests: [${request}]`, `    summary: "Lot ${id}"`]),
  ];
  return ["format: 1", "lots:", ...lots.flat(), ""].join("\n");
}

function requestFile(id: string): string {
  return `---\nformat: 1\nid: ${id}\ntype: feature\ntitle: Request ${id}\nwave: W2\ncomponents: [kernel]\n---\n## Need\nA need.\n`;
}

function storyFile(request: string, id: string): string {
  return `---\nformat: 1\nid: ${id}\nrequest: ${request}\ntitle: Story ${id}\ncomponent: kernel\nrules: []\n---\n## Behaviour\nIt works.\n`;
}

function mainFiles(): Record<string, string> {
  const files: Record<string, string> = {
    ".factory/project.yaml": "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\ncomponents:\n  kernel: {}\n",
    ".factory/plan.yaml": plan(),
    [STEPS]: MAIN_STEPS,
    [GATES]: line(gate(T_GATE, `${SPECIFIED}/S-1`)),
  };
  for (const [request, stories] of Object.entries(STORIES)) {
    files[`.factory/requests/${request}/request.md`] = requestFile(request);
    for (const id of stories) files[`.factory/requests/${request}/stories/${id}.md`] = storyFile(request, id);
  }
  return files;
}

async function identity(dir: string): Promise<void> {
  await git(["config", "user.name", "Ada"], dir);
  await git(["config", "user.email", "ada@example.com"], dir);
}

/** Commits `files` on top of `main` of `dir` and points `refs/heads/<branch>` at the commit; returns it. */
export async function branchFrom(dir: string, branch: string, files: Readonly<Record<string, string>>): Promise<string> {
  const main = await git(["rev-parse", "refs/heads/main"], dir);
  const commit = await commitOnto(dir, main, files, `state: ${branch}`);
  await setBranch(dir, branch, commit);
  return commit;
}

export interface StatusRepoOptions {
  /** The text of `.factory/state/steps.jsonl` on the local `fx/REQ-911/integration`; default: main's lines and a `started` record. */
  readonly localSteps?: string;
  /** More files of the second clone's `fx/REQ-912/integration`. */
  readonly clonedFiles?: Readonly<Record<string, string>>;
}

export interface StatusRepo {
  /** The temporary folder holding everything, removed afterwards. */
  readonly parent: string;
  /** The repository `fx status` runs in. */
  readonly root: string;
  /** The second clone, holding `fx/REQ-912/integration`. */
  readonly clone: string;
}

/**
 * A plain git repository in a fresh temporary folder (no `withStoryRepo`, no `fx gate`): `main` holds the plan of
 * one W1 lot and four W2 lots, the four request folders and their records; `fx/REQ-911/integration` is a local
 * branch, and a second clone holds `fx/REQ-912/integration`. Everything is removed afterwards.
 */
export async function withStatusRepo<T>(fn: (repo: StatusRepo) => Promise<T>, options: StatusRepoOptions = {}): Promise<T> {
  const parent = await realpath(await mkdtemp(join(tmpdir(), "fx-status-")));
  const root = join(parent, "repo");
  const clone = join(parent, "clone");
  try {
    for (const [path, text] of Object.entries(mainFiles())) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }
    await git(["init", "-q", "-b", "main"], root);
    await identity(root);
    await git(["add", "-A"], root);
    await git(["commit", "-q", "-m", "initial"], root);
    await branchFrom(root, LOCAL_BRANCH, { [STEPS]: options.localSteps ?? MAIN_STEPS + line(step(T_STARTED, `${LOCAL}/S-1`, "started")) });
    await git(["clone", "-q", root, clone], parent);
    await identity(clone);
    await branchFrom(clone, CLONED_BRANCH, { [STEPS]: MAIN_STEPS + line(step(T_STARTED, `${CLONED}/S-1`, "started")), ...options.clonedFiles });
    return await fn({ parent, root, clone });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
}

/**
 * Adds a bare `origin` whose `main` holds one more commit with `steps` as `.factory/state/steps.jsonl`, and fetches
 * that `main` into `refs/remotes/origin/main` of the repository; returns the sha of `origin/main`.
 */
export async function addOrigin(repo: StatusRepo, steps: string): Promise<string> {
  const origin = join(repo.parent, "origin.git");
  await git(["clone", "-q", "--bare", repo.root, origin], repo.parent);
  await identity(origin);
  const main = await git(["rev-parse", "refs/heads/main"], origin);
  const commit = await commitOnto(origin, main, { [STEPS]: steps }, "land: the stories of REQ-911");
  await git(["update-ref", "refs/heads/main", commit], origin);
  await git(["remote", "add", "origin", origin], repo.root);
  await git(["fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main"], repo.root);
  return commit;
}

export interface StatusDocument {
  readonly main: { readonly ref: string; readonly sha: string };
  readonly lots: readonly Record<string, unknown>[];
  readonly requests: readonly Record<string, unknown>[];
}

export function statusDocument(stdout: string): StatusDocument {
  return JSON.parse(stdout) as StatusDocument;
}

/** The state of `id` in the `requests` of `fx status --json`: the entry one of whose fields is the request id. */
export function requestOf(doc: StatusDocument, id: string): Record<string, unknown> {
  const found = doc.requests.find((request) => Object.values(request).includes(id));
  if (found === undefined) throw new Error(`no request ${id} in ${JSON.stringify(doc.requests)}`);
  return found;
}
