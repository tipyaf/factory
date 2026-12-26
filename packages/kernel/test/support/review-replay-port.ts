import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * REQ-070/S-3: runs the proofs on this machine, for the port `replay` of a test. It starts no sandbox, so a test outside
 * the folder of the host tests can use it; `review-replay-main.ts` has its own test there.
 */

export interface ReplayAsked {
  readonly command: string;
  readonly state: "head" | "base" | { readonly change: string; readonly files?: readonly string[] };
}

interface Replayed {
  readonly result: "still there" | "gone" | "cannot tell";
  readonly exit: number | null;
  readonly seconds: number;
  readonly output: string;
}

const NOT_RUN: Replayed = { result: "cannot tell", exit: null, seconds: 0, output: "" };

/** Each file of `folder` by its path, without what git keeps. */
function contents(folder: string): Map<string, string> {
  const names = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name));
  const own = names.filter((path) => !/^\.git(\/|$)/.test(relative(folder, path)));
  return new Map(own.map((path) => [relative(folder, path), lstatSync(path).isSymbolicLink() ? `-> ${readlinkSync(path)}` : readFileSync(path, "base64")]));
}

function changedFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path));
}

function replayed(env: Readonly<Record<string, string>>, source: string, { command, state }: ReplayAsked): Replayed {
  if (state === "base") throw new Error("the tests of this port ask for no state `base`");
  const parent = mkdtempSync(join(env["TMPDIR"] ?? "", "proof-"));
  const copy = join(parent, "copy");
  const shell = (text: string): ReturnType<typeof spawnSync> => spawnSync("bash", ["-c", text], { cwd: copy, env, encoding: "utf8" });
  try {
    // The clone of the session cannot be written, and a copy of it keeps its modes.
    for (const args of [["cp", "-R", source, copy], ["chmod", "-R", "u+w", copy]]) {
      const made = spawnSync(args[0] ?? "", args.slice(1), { encoding: "utf8" });
      if (made.status !== 0) throw new Error(made.stderr);
    }
    if (typeof state === "object") {
      const before = contents(copy);
      const { status } = shell(state.change);
      const changed = changedFiles(before, contents(copy));
      const { files = changed } = state;
      if (status !== 0 || !changed.some((path) => files.includes(path))) return NOT_RUN;
    }
    const { status, stdout, stderr } = shell(command);
    const unknown = status === null || [124, 126, 127].includes(status) || status > 128;
    return { result: unknown ? "cannot tell" : status === 0 ? "gone" : "still there", exit: status, seconds: 0.1, output: `${String(stdout)}${String(stderr)}` };
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
}

/** Runs each proof in a new copy of the installed head in `folder`, or of the clone when there is no installed copy. */
export function replayInCopies(env: Readonly<Record<string, string>>, folder: string, runs: readonly ReplayAsked[]): Promise<readonly Replayed[]> {
  const source = [join(folder, "installed"), join(folder, "repo")].find((path) => existsSync(path));
  if (source === undefined) return Promise.reject(new Error(`no clone in ${folder}`));
  return Promise.resolve().then(() => runs.map((item) => replayed(env, source, item)));
}
