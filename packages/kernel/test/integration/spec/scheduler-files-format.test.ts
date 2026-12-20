import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const DOC = join(repoRoot, "docs", "bootstrap", "02-spec-format.md");
const HEADING = "## Scheduler files (from lot 2.11)";
const BEFORE = "## State records (L0–L2)";
const AFTER = "## Playbook file (from W1)";

const NAMES = [
  "backlog.yaml",
  "order",
  "after",
  "scheduler.max_parallel",
  "scheduled",
  "schedule_ended",
  "schedule_held",
  "schedule_resumed",
  "done",
  "no-progress",
  "paused",
  "cap",
  "failed",
  "stopped",
];

const PATHS = [
  ".factory/backlog.yaml",
  ".factory/project.yaml",
  ".fx/scheduler/lease.json",
  ".fx/scheduler/stop",
  ".fx/scheduler/takeover",
  ".fx/scheduler/children.json",
];

function headingAt(lines: readonly string[], heading: string): number {
  return lines.findIndex((line) => line.trim() === heading);
}

/** The inline code spans of a text. */
function spans(text: string): string[] {
  return [...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? "");
}

describe("the scheduler files in the spec format document", () => {
  it("REQ-033/S-6/AC-7 a section between the state records and the playbook file names the files, keys, records and reasons", async () => {
    const lines = (await readFile(DOC, "utf8")).split("\n");
    const start = headingAt(lines, HEADING);
    const before = headingAt(lines, BEFORE);
    const after = headingAt(lines, AFTER);
    expect(start, HEADING).toBeGreaterThan(-1);
    expect(before).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(start);

    const section = lines.slice(start + 1, after).join("\n");
    const code = spans(section);
    const missing = NAMES.filter((name) => !code.some((span) => span === name || span.endsWith(`/${name}`)));
    expect(missing).toEqual([]);
    expect(PATHS.filter((path) => !code.includes(path))).toEqual([]);
  });
});
