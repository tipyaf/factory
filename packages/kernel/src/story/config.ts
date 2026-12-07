import { parse } from "yaml";

/** What the story loop reads from `.factory/project.yaml`. */
export interface LoopConfig {
  readonly level: string;
  readonly mainBranch: string;
  readonly maxGreenRuns: number;
  /** Component ID → path and stack profile (relative to `.factory/`). */
  readonly components: Readonly<Record<string, { readonly path: string; readonly profile?: string }>>;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Reads the loop settings of `project.yaml`, with defaults for what is absent. Pure. */
export function readLoopConfig(text: string): LoopConfig {
  let data: Record<string, unknown>;
  try {
    data = record(parse(text));
  } catch {
    data = {};
  }
  const project = record(data["project"]);
  const level = project["autonomy_level"];
  const repositories = Array.isArray(project["repositories"]) ? (project["repositories"] as unknown[]) : [];
  const branch = record(repositories[0])["main_branch"];
  const max = record(data["story_loop"])["max_green_runs"];
  const components: Record<string, { path: string; profile?: string }> = {};
  for (const [id, value] of Object.entries(record(data["components"]))) {
    const path = record(value)["path"];
    const profile = record(value)["stack_profile"];
    if (typeof path !== "string") continue;
    components[id] = typeof profile === "string" ? { path, profile } : { path };
  }
  return {
    level: typeof level === "string" && /^L[0-4]$/.test(level) ? level : "unknown",
    mainBranch: typeof branch === "string" && branch !== "" ? branch : "main",
    maxGreenRuns: Number.isInteger(max) && (max as number) > 0 ? (max as number) : 3,
    components,
  };
}
