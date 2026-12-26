import { spawn } from "node:child_process";
import { posix } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { ReplayRequest } from "../check/review-proof.ts";
import type { CloneFacts } from "../check/review-run.ts";
import type { SessionCommand } from "../check/review-session.ts";
import type { ReplayRun } from "../check/review-shape.ts";
import { git } from "../git/git.ts";
import { commitPack, kernelFiles, MAIN } from "./review-pull.ts";

export interface ScriptRun {
  readonly exit: number | null;
  readonly stdout: string;
  readonly timed_out: boolean;
}

export interface ReviewPorts {
  readonly run: (script: string, args: readonly string[], seconds: number) => Promise<ScriptRun>;
  readonly put: (folder: string, files: ReadonlyMap<string, Uint8Array>) => Promise<void>;
  readonly get: (path: string) => Promise<Uint8Array | undefined>;
  readonly claude: string;
  /** Runs the proofs on the clones of `folder`, one after another. */
  readonly replay: (folder: string, runs: readonly ReplayRequest[]) => Promise<readonly ReplayRun[]>;
  readonly now: () => Date;
}

const FILE_LIMIT = 2 * 1024 * 1024;
const SHORT_SECONDS = 300;
const INSTALL_SECONDS = 900;
/** The script ends the session itself; the port waits longer. */
const MARGIN_SECONDS = 120;

const GIT = "export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1";

const MAKE = `set -eu
umask 077
folder=$(mktemp -d "\${TMPDIR:-/tmp}/fx-review.XXXXXXXX")
mkdir "$folder/input" "$folder/cwd" "$folder/tmp"
printf '%s\\n%s\\n' "$folder" "$HOME"
`;

const CLONE = `set -eu
${GIT}
cd "$1"
git init -q --template= "$2"
git -C "$2" index-pack --stdin < pack/objects.pack >/dev/null
printf '%s\\n' "$3" "$4" | sort -u > "$2/.git/shallow"
git -C "$2" config core.symlinks false
git -C "$2" -c core.hooksPath=/dev/null checkout -q --detach "$3"
`;

const INSPECT = `set -eu
${GIT}
cd "$1/repo"
git for-each-ref --format='ref %(refname)'
git remote | sed 's/^/remote /'
if [ -e .git/objects/info/alternates ]; then echo alternates; fi
git cat-file --batch-all-objects --batch-check='object %(objectname)'
`;

const INSTALL = `export TMPDIR="$1/tmp" NODE_DISABLE_COMPILE_CACHE=1
node "$1/kernel/src/cli/box-install-main.ts" "$1/\${2:-installed}" "$1/store" 2>&1
code=$?
if [ "$code" -ne 0 ]; then rm -rf -- "$1/\${2:-installed}" "$1/store"; fi
exit "$code"
`;

/** A tool may leave a cache in the temporary folder. */
const VERSIONS = `export TMPDIR="$1/tmp" NODE_DISABLE_COMPILE_CACHE=1
for tool in git node pnpm; do printf '%s: ' "$tool"; "$tool" --version 2>/dev/null || echo absent; done
`;

const EXECUTABLE = `chmod 755 "$1/input/bin/fx"
`;

const SESSION = `set -u
folder=$1 seconds=$2 claude=$3 count=$4
shift 4
vars=()
while [ "$count" -gt 0 ]; do vars+=("$1"); shift; count=$((count - 1)); done
snapshot() {
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$folder/repo" --no-optional-locks -c core.fsmonitor=false status --porcelain --untracked-files=all --ignored 2>&1
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$folder/repo" rev-parse HEAD 2>&1
}
before=$(snapshot)
cd "$folder/cwd" || exit 1
set -m
env -i "\${vars[@]}" "$claude" "$@" < "$folder/input/prompt.md" &
session=$!
printf '%s\\n' "$session" > "$folder/session.pid" || kill -KILL -- "-$session"
(sleep "$seconds"; : > "$folder/late"; kill -KILL -- "-$session") > /dev/null 2>&1 &
watcher=$!
wait "$session"
code=$?
kill -KILL -- "-$watcher" "-$session" 2>/dev/null
rm -f "$folder/session.pid"
if [ -e "$folder/late" ]; then code=124; fi
changed=0
if [ "$(snapshot)" != "$before" ]; then changed=1; fi
printf '\\nfx-session %s %s\\n' "$code" "$changed"
`;

const REMOVE = `case "$1" in */fx-review.*) ;; *) exit 1 ;; esac
if [ -f "$1/session.pid" ]; then kill -KILL -- "-$(cat "$1/session.pid")" 2>/dev/null; fi
chmod -R u+rwX "$1" 2>/dev/null
rm -rf -- "$1"
`;

async function ran(ports: ReviewPorts, script: string, args: readonly string[], seconds = SHORT_SECONDS): Promise<string> {
  const result = await ports.run(script, args, seconds);
  if (result.exit !== 0) throw new Error(`a script of the box ended with exit code ${String(result.exit)}`);
  return result.stdout;
}

export interface Folder {
  readonly path: string;
  readonly home: string;
}

export async function makeFolder(ports: ReviewPorts): Promise<Folder> {
  const [path = "", home = ""] = (await ran(ports, MAKE, [])).split("\n");
  if (!posix.isAbsolute(path) || !posix.isAbsolute(home)) throw new Error("the box gave no folder");
  return { path, home };
}

export async function removeFolder(ports: ReviewPorts, folder: Folder): Promise<void> {
  await ran(ports, REMOVE, [folder.path]);
}

export interface Commits {
  readonly head: string;
  readonly base: string;
}

/** A clone `name` of the two commits, without their history, from the pack of their objects. */
export async function cloneInto(ports: ReviewPorts, folder: Folder, name: "repo" | "installed" | "main", pack: Uint8Array, { head, base }: Commits): Promise<void> {
  await ports.put(posix.join(folder.path, "pack"), new Map([["objects.pack", pack]]));
  await ran(ports, CLONE, [folder.path, name, head, base]);
}

export async function inspectClone(ports: ReviewPorts, folder: Folder): Promise<CloneFacts> {
  const lines = (await ran(ports, INSPECT, [folder.path])).split("\n");
  const named = (word: string): string[] => lines.filter((line) => line.startsWith(`${word} `)).map((line) => line.slice(word.length + 1));
  return { refs: named("ref").length, remotes: named("remote").length, alternates: lines.includes("alternates"), objects: named("object") };
}

/** Installs the dependencies of `installed/` with the kernel of `files`; why it failed, else `undefined`. */
export async function installDependencies(ports: ReviewPorts, folder: Folder, files: ReadonlyMap<string, Uint8Array>, name: "installed" | "main" = "installed"): Promise<string | undefined> {
  await ports.put(posix.join(folder.path, "kernel"), files);
  const result = await ports.run(INSTALL, name === "installed" ? [folder.path] : [folder.path, name], INSTALL_SECONDS);
  if (result.exit === 0) return undefined;
  return result.stdout.trim() || `the install ended with exit code ${String(result.exit)}`;
}

export const toolVersions = (ports: ReviewPorts, folder: Folder): Promise<string> => ran(ports, VERSIONS, [folder.path]);

/** Writes the files of `input/` and the start of `cwd/`. */
export async function putSession(ports: ReviewPorts, folder: Folder, input: ReadonlyMap<string, Uint8Array>, findings: Uint8Array): Promise<void> {
  await ports.put(posix.join(folder.path, "input"), input);
  await ports.put(posix.join(folder.path, "cwd"), new Map([["findings.json", findings]]));
  await ran(ports, EXECUTABLE, [folder.path]);
}

export const putInput = (ports: ReviewPorts, folder: Folder, name: string, text: string): Promise<void> =>
  ports.put(posix.join(folder.path, "input"), new Map([[name, Buffer.from(text)]]));

/** A named file that the session wrote, else `undefined`. */
export async function writtenText(ports: ReviewPorts, folder: Folder, name: "findings.json" | "guarantees.json"): Promise<string | undefined> {
  const bytes = await ports.get(posix.join(folder.path, "cwd", name));
  return bytes === undefined || bytes.length > FILE_LIMIT ? undefined : Buffer.from(bytes).toString("utf8");
}

export interface Ended {
  readonly log: string;
  readonly exit: number | null;
  readonly clone_changed: boolean;
}

/** Runs the session; `watch` is called every 5 seconds while it runs. */
export async function runSession(
  ports: ReviewPorts,
  folder: Folder,
  command: SessionCommand,
  minutes: number,
  watch: () => Promise<void>,
): Promise<Ended> {
  const env = Object.entries(command.env).map(([name, value]) => `${name}=${value}`);
  const args = [folder.path, String(minutes * 60), ports.claude, String(env.length), ...env, ...command.args];
  const over = new AbortController();
  const running = ports.run(SESSION, args, minutes * 60 + MARGIN_SECONDS).finally(() => {
    over.abort();
  });
  const watching = (async () => {
    while (!over.signal.aborted) {
      await wait(5000, undefined, { signal: over.signal }).catch(() => undefined);
      await watch();
    }
  })();
  // Also after a failure: a delivery under way would make the folder again after its removal.
  await Promise.allSettled([running, watching]);
  const [result] = await Promise.all([running, watching]);
  const trailer = /\nfx-session (\d+) ([01])\n$/.exec(result.stdout);
  if (trailer === null) return { log: result.stdout, exit: null, clone_changed: false };
  return { log: result.stdout.slice(0, trailer.index), exit: Number(trailer[1]), clone_changed: trailer[2] === "1" };
}

/** Each file is written whole from the standard input, also in a folder that is read only. */
const PUT = `{
set -eu
folder=$1
shift
while [ "$#" -gt 0 ]; do
  path=$folder/$1
  dir=\${path%/*}
  mkdir -p "$dir"
  mode=$(stat -c %a "$dir")
  chmod u+w "$dir"
  head -c "$2" > "$path.part"
  mv -f "$path.part" "$path"
  chmod "$mode" "$dir"
  shift 2
done
exit 0
}
`;

const GET = `if [ ! -f "$1" ] || [ -L "$1" ]; then exit 3; fi
if [ "$(wc -c < "$1")" -gt ${String(FILE_LIMIT)} ]; then exit 3; fi
base64 < "$1"
`;

/** `bash -s` in the box: the script, then what it reads, on the standard input. */
function inBox(input: string | Uint8Array, args: readonly string[], seconds: number): Promise<ScriptRun> {
  const name = process.env["FACTORY_BOX_NAME"] ?? "factory";
  return new Promise((resolve, reject) => {
    const child = spawn("limactl", ["shell", "--workdir", "/", name, "--", "bash", "-s", "--", ...args], { stdio: ["pipe", "pipe", "ignore"], detached: true });
    const chunks: Buffer[] = [];
    let late = false;
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
    const timer = setTimeout(() => {
      late = true;
      if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
    }, seconds * 1000);
    child.on("error", reject);
    child.on("close", (exit) => {
      clearTimeout(timer);
      // 255 is the exit code of a connection that failed.
      if (exit === 255) reject(new Error("the box does not answer"));
      else resolve({ exit: late ? null : exit, stdout: Buffer.concat(chunks).toString("utf8"), timed_out: late });
    });
  });
}

const REPLAY = `export NODE_DISABLE_COMPILE_CACHE=1
node "$1/main/packages/kernel/src/cli/review-replay-main.ts" "$1"
`;
/** Two states and their change, each of 120 seconds at most, with the copies. */
const RUN_SECONDS = 600;

/** A checkout of `main` with its dependencies in `main/` of the folder of the proofs, which no session reads. */
async function mainApart(ports: ReviewPorts, folder: string): Promise<void> {
  const found = await ports.run(`test -d "$1/main/node_modules"\n`, [folder], SHORT_SECONDS);
  if (found.exit === 0) return;
  const root = process.cwd();
  const main = (await git(["rev-parse", "--verify", MAIN], root)).stdout.trim();
  const apart: Folder = { path: folder, home: "" };
  await cloneInto(ports, apart, "main", await commitPack(root, [main]), { head: main, base: main });
  const failed = await installDependencies(ports, apart, await kernelFiles(root, "cli/box-install-main.ts"), "main");
  if (failed !== undefined) throw new Error(`main cannot be installed apart: ${failed}`);
}

export const boxPorts: ReviewPorts = {
  run: inBox,
  async put(folder, files) {
    const args = [folder, ...[...files].flatMap(([name, bytes]) => [name, String(bytes.length)])];
    const result = await inBox(Buffer.concat([Buffer.from(PUT), ...files.values()]), args, SHORT_SECONDS);
    if (result.exit !== 0) throw new Error("a file cannot be written in the box");
  },
  async get(path) {
    const result = await inBox(GET, [path], SHORT_SECONDS);
    if (result.exit === 3) return undefined;
    if (result.exit !== 0) throw new Error("a file of the box cannot be read");
    return Buffer.from(result.stdout, "base64");
  },
  claude: "claude",
  async replay(folder, runs) {
    await mainApart(boxPorts, folder);
    await boxPorts.put(folder, new Map([["runs.json", Buffer.from(JSON.stringify(runs))]]));
    return JSON.parse(await ran(boxPorts, REPLAY, [folder], runs.length * RUN_SECONDS)) as readonly ReplayRun[];
  },
  now: () => new Date(),
};
