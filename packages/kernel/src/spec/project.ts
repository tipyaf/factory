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
