import { dirname, join, resolve } from "node:path";
import { isMap, isScalar, LineCounter, parseDocument } from "yaml";
import { problem } from "./common.ts";
import type { SpecFs } from "./fs.ts";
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

/** The nearest directory, from `start` upwards, that holds a `.factory/` folder. */
export async function findFactoryRoot(start: string, fs: SpecFs): Promise<string | undefined> {
  let dir = resolve(start);
  for (;;) {
    if (await fs.isDirectory(join(dir, ".factory"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** `project.autonomy_level` from the text of `.factory/project.yaml`, or undefined when absent or invalid. */
export function readProjectLevel(text: string): string | undefined {
  const document = parseDocument(text);
  if (document.errors.length > 0) return undefined;
  const level = document.getIn(["project", "autonomy_level"]);
  return typeof level === "string" && /^L[0-4]$/.test(level) ? level : undefined;
}

/** The `path` of each component declared in the text of `.factory/project.yaml`; empty when the file is invalid. Pure. */
export function readComponentPaths(text: string): string[] {
  const document = parseDocument(text);
  if (document.errors.length > 0 || !isMap(document.contents)) return [];
  const components = document.contents.get("components", true);
  if (!isMap(components)) return [];
  return components.items.flatMap((pair) => {
    const path = isMap(pair.value) ? pair.value.get("path") : undefined;
    return typeof path === "string" && path !== "" ? [path] : [];
  });
}

/** The `path` of each component by ID, from the text of `.factory/project.yaml`; empty when the file is invalid. Pure. */
export function readComponentPathMap(text: string): Map<string, string> {
  const result = new Map<string, string>();
  const document = parseDocument(text);
  if (document.errors.length > 0 || !isMap(document.contents)) return result;
  const components = document.contents.get("components", true);
  if (!isMap(components)) return result;
  for (const pair of components.items) {
    const path = isMap(pair.value) ? pair.value.get("path") : undefined;
    if (isScalar(pair.key) && typeof path === "string" && path !== "") result.set(String(pair.key.value), path);
  }
  return result;
}

const DEFAULT_DECISIONS_PATH = "docs/decisions";

/** `paths.decisions` from the text of `.factory/project.yaml`, `docs/decisions` when absent or invalid. Pure. */
export function readDecisionsPath(text: string): string {
  const document = parseDocument(text);
  if (document.errors.length > 0) return DEFAULT_DECISIONS_PATH;
  const path = document.getIn(["paths", "decisions"]);
  return typeof path === "string" && path.trim() !== "" ? path.trim() : DEFAULT_DECISIONS_PATH;
}

/** `paths.security_checklist` from the text of `.factory/project.yaml`, trimmed; `undefined` when absent, empty, not a text or invalid. Pure. */
export function readSecurityChecklistPath(projectText: string): string | undefined {
  const document = parseDocument(projectText);
  if (document.errors.length > 0) return undefined;
  const path = document.getIn(["paths", "security_checklist"]);
  return typeof path === "string" && path.trim() !== "" ? path.trim() : undefined;
}
