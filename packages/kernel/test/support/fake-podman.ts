import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** How one `podman run` of the fake plays. */
export interface PodmanPlay {
  /** The probe of the nested sandbox fails in the report. */
  readonly probeFails?: boolean;
  /** The exit code once the prompt is read, 0 by default. */
  readonly exit?: number;
  /** The container is killed (137) once its report is out, before it reads its stdin. */
  readonly killed?: boolean;
  /** Another container that is there as soon as this one starts. */
  readonly rival?: FakeContainer;
}

/** A container as the fake keeps it, one JSON file each. */
export interface FakeContainer {
  readonly name: string;
  readonly state: string;
  /** Milliseconds since the epoch. */
  readonly created: number;
  readonly labels: Readonly<Record<string, string>>;
  /** The process of the fake that plays it, null for a container that was there before. */
  readonly pid: number | null;
  readonly exitCode: number;
  /** Goes away as soon as another container is removed, as if its run had ended meanwhile. */
  readonly leaves?: boolean;
}

export interface PodmanPlan {
  /** The last one repeats. */
  readonly plays: readonly PodmanPlay[];
  /** A removal answers that all is well, and the container stays in the list. */
  readonly stuck: boolean;
  /** What every list call prints and its exit code, instead of the containers. */
  readonly list?: { readonly output: string; readonly code: number };
  /** The parent of the run folders, whose entries are noted at each call. */
  readonly runtimeFolder: string;
}

/** One call of the fake, or one event the test itself marked, in the order they happened. */
export interface PodmanEvent {
  readonly event: string;
  /** Without a leading `container`: `podman container ls` is noted as `ls`. */
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly runFolders: readonly string[];
  /** The containers whose `podman run` was still there when the call was made. */
  readonly clients: readonly string[];
  /** What `podman run` found of the run folder. */
  readonly found?: { readonly login: string; readonly loginMode: number; readonly folderMode: number; readonly call: string; readonly callMode: number };
}

export interface FakePodman {
  readonly bin: string;
  mark(event: string): void;
  events(): Promise<PodmanEvent[]>;
  /** What each `podman run` read on its stdin, in order. */
  prompts(): Promise<string[]>;
  /** The names of the containers that are left. */
  containers(): Promise<string[]>;
}

/** Writes in `dir` a `podman` that starts no container: it keeps a list of them, notes each call and plays the entry program. */
export async function fakePodman(dir: string, plan: Partial<PodmanPlan> & Pick<PodmanPlan, "runtimeFolder">, containers: readonly FakeContainer[] = []): Promise<FakePodman> {
  const log = join(dir, "log.jsonl");
  const list = join(dir, "containers");
  await mkdir(list, { recursive: true });
  await writeFile(log, "");
  await writeFile(join(dir, "plan.json"), JSON.stringify({ plays: [{}], stuck: false, ...plan }));
  for (const container of containers) await writeFile(join(list, `${container.name}.json`), JSON.stringify(container));
  const bin = join(dir, "podman");
  const program = fileURLToPath(new URL("fake-podman-program.ts", import.meta.url));
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${program}" "${dir}" "$@"\n`, { mode: 0o755 });
  return {
    bin,
    mark: (event) => {
      const line: PodmanEvent = { event, args: [], env: {}, runFolders: [], clients: [] };
      appendFileSync(log, `${JSON.stringify(line)}\n`);
    },
    events: async () => (await readFile(log, "utf8")).split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as PodmanEvent),
    prompts: async () => {
      const names = (await readdir(dir)).filter((name) => name.startsWith("stdin-")).sort();
      return Promise.all(names.map((name) => readFile(join(dir, name), "utf8")));
    },
    containers: async () => (await readdir(list)).map((name) => name.replace(/\.json$/, "")).sort(),
  };
}
