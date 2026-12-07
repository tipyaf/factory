import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import { problem } from "./common.ts";
import type { Problem } from "./read.ts";

export interface ProjectComponents {
  readonly ids: readonly string[];
  readonly problems: readonly Problem[];
}

/** The component names declared under `components:` in the text of `.factory/project.yaml`. Pure. */
export function readProjectComponents(text: string): ProjectComponents {
  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  const error = document.errors[0];
  if (error !== undefined) {
    const message = error.message.split("\n")[0] ?? error.code;
    return { ids: [], problems: [problem("PROJECT_INVALID", message, error.linePos?.[0].line ?? 1)] };
  }
  const components = isMap(document.contents) ? document.contents.get("components", true) : undefined;
  if (!isMap(components)) {
    return { ids: [], problems: [problem("PROJECT_INVALID", "`components` must map component names to settings", 1)] };
  }
  const ids = components.items.flatMap((pair) => (isScalar(pair.key) ? [String(pair.key.value)] : []));
  return { ids, problems: [] };
}

export async function isDirectory(path: string): Promise<boolean> {
  return stat(path).then(
    (info) => info.isDirectory(),
    () => false,
  );
}

/** The nearest directory, from `start` upwards, that holds a `.factory/` folder. */
export async function findFactoryRoot(start: string): Promise<string | undefined> {
  let dir = resolve(start);
  for (;;) {
    if (await isDirectory(join(dir, ".factory"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}
