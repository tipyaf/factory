import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** REQ-022/S-4, REQ-074/S-8: a `gh` that keeps the pull requests of a bare `origin` and logs its calls. No network. */

export interface Pull {
  readonly number: number;
  readonly url: string;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
  readonly headRefName: string;
  readonly baseRefName: string;
  readonly headRefOid: string;
  readonly isCrossRepository: boolean;
  /** How many lists still answer the old head after its branch moved on `origin`. */
  readonly late: number;
}

export interface GhPlan {
  readonly bare: string;
  /** What `gh pr create` prints, and its exit code. */
  readonly output: string;
  readonly exit: number;
  readonly pulls: readonly Pull[];
}

export interface FakeGh {
  readonly env: Readonly<Record<string, string>>;
  /** The arguments of each call so far, in order. */
  calls(): Promise<string[][]>;
  /** The calls of `gh pr create` so far. */
  creates(): Promise<string[][]>;
  /** The body file of the last pull request created. */
  body(): Promise<string>;
  /** A person merges every open pull request. */
  mergeAll(): Promise<void>;
}

const PROGRAM = fileURLToPath(new URL("fake-gh-program.ts", import.meta.url));

/**
 * Writes a fake `gh` in `dir`, beside the bare `origin.git`: `gh pr create` prints `output`, exits with `exit` and adds a pull
 * request when it prints a URL; `gh pr list` lists `pulls` and those it added.
 */
export async function fakeGh(dir: string, output: string, exit = 0, pulls: readonly Pull[] = []): Promise<FakeGh> {
  await mkdir(dir, { recursive: true });
  const [bin, planFile] = [join(dir, "gh"), join(dir, "plan.json")];
  const plan: GhPlan = { bare: join(dir, "..", "origin.git"), output, exit, pulls };
  await writeFile(planFile, JSON.stringify(plan));
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${PROGRAM}" "${dir}" "$@"\n`, { mode: 0o755 });
  const calls = async (): Promise<string[][]> => {
    const text = await readFile(join(dir, "gh-calls.jsonl"), "utf8").catch(() => "");
    return text.split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as string[]);
  };
  return {
    env: { FX_GH_BIN: bin },
    calls,
    creates: async () => (await calls()).filter((call) => call[0] === "pr" && call[1] === "create"),
    body: () => readFile(join(dir, "body.md"), "utf8"),
    async mergeAll() {
      const current = JSON.parse(await readFile(planFile, "utf8")) as GhPlan;
      await writeFile(planFile, JSON.stringify({ ...current, pulls: current.pulls.map((pull) => (pull.state === "OPEN" ? { ...pull, state: "MERGED" } : pull)) }));
    },
  };
}
