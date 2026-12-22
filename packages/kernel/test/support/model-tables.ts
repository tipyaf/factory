import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PROJECT_FILES } from "./story-repo.ts";

/** REQ-052: the pricing tables and the `agents:` settings of a test repository. */

export const PROJECT_PATH = ".factory/project.yaml";
/** A table of a past month: it applies to any run of today. */
export const PAST_TABLE = ".factory/pricing/2020-01.yaml";

/** The text of a valid pricing table of `models`. */
export function priceTable(...models: readonly string[]): string {
  const prices = "{ input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 }";
  return ["format: 1", "models:", ...models.map((model) => `  ${model}: ${prices}`), ""].join("\n");
}

/** The test project's `project.yaml` with one flow mapping of settings per agent, and the lines of `extra` before them. */
export function projectWith(agents: Readonly<Record<string, string>>, extra: readonly string[] = []): string {
  const lines = Object.entries(agents).map(([name, settings]) => `  ${name}: { ${settings} }`);
  return `${PROJECT_FILES[PROJECT_PATH] ?? ""}${[...extra, "agents:", ...lines, ""].join("\n")}`;
}

export async function writeAll(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** The `--model` of each agent run of a fake `claude`, in order. */
export function startedModels(calls: readonly Record<string, unknown>[]): (string | undefined)[] {
  return calls
    .filter((call) => "prompt" in call)
    .map((call) => {
      const args = call["args"] as string[];
      const index = args.indexOf("--model");
      return index < 0 ? undefined : args[index + 1];
    });
}
