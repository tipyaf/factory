import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { parsePlan, type PlanResult } from "../spec/plan.ts";

/** Reads and parses `.factory/plan.yaml`; a missing file is a `PLAN_FORMAT` problem. */
export async function readPlan(root: string): Promise<PlanResult> {
  const text = await nodeFs.readText(join(root, ".factory", "plan.yaml"));
  if (text === undefined) return { problems: [{ code: "PLAN_FORMAT", message: "`.factory/plan.yaml` cannot be read", line: 1 }] };
  return parsePlan(text);
}

/** The number of story files of each request; a request with no `stories/` folder is absent. */
export async function storyCounts(root: string, requests: readonly string[]): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const request of requests) {
    const dir = join(root, ".factory", "requests", request, "stories");
    if (!(await nodeFs.isDirectory(dir))) continue;
    counts[request] = (await nodeFs.list(dir)).filter((name) => name.endsWith(".md")).length;
  }
  return counts;
}
