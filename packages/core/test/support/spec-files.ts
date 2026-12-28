/** Checkouts with spec files and a project file that names stacks, and the document of `core usage`. */
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { dataFolder, MARKER, type Run, write, writeList } from "./import-home.ts";
import { runCore } from "./read-records.ts";

export interface UsageGroup {
  readonly project: string;
  readonly type: string;
  readonly step: string;
  readonly agent: string;
  readonly stack: string;
  readonly size: string;
  readonly comparable: boolean;
  readonly runs: number;
  readonly cost_computed: number | null;
  readonly cost_unknown: number;
  readonly duration_ms: number | null;
  readonly turns: number | null;
}

export interface UsageLimit {
  readonly project: string;
  readonly known: boolean;
  readonly state: string;
  readonly windows: readonly { readonly window: string; readonly utilization: number | null; readonly resets_at: string | null; readonly at: string; readonly state: string }[];
}

export interface UsageDocument {
  readonly groups: readonly UsageGroup[];
  readonly limits: readonly UsageLimit[];
  readonly facts: readonly { readonly project: string; readonly request: string; readonly from: string }[];
  readonly unread: readonly { readonly project: string; readonly request: string; readonly reason: string }[];
  readonly problems: readonly Problem[];
}

/** A YAML key that is a list: a parser that warns about it quotes the marker. */
const LIST_KEY = `? [${MARKER}, other]\n: a value\n`;

export function requestFolder(request: string): string {
  return `.factory/requests/${request}`;
}

export function storyPath(request: string, id: string): string {
  return `${requestFolder(request)}/stories/${id}.md`;
}

/** The project file of `project`, whose component `kernel` has this stack. */
export function writeStack(checkout: string, project: string, stack: string): void {
  const repository = "  repositories:\n    - { url: https://example.invalid/repo, main_branch: main }\n";
  const component = `components:\n  kernel:\n    path: packages/kernel\n    stack_profile: profiles/${stack}.yaml\n`;
  write(checkout, ".factory/project.yaml", `format: 1\nproject:\n  id: ${project}\n${repository}${component}${LIST_KEY}`);
}

export function requestText(request: string): string {
  return `---\nformat: 1\nid: ${request}\ntype: feature\ntitle: ${MARKER} a request\ncomponents: [kernel]\n${LIST_KEY}---\n## Need\n${MARKER}\n`;
}

/** A story of the component `kernel` with this many predicted files and criteria. */
export function storyText(request: string, id: string, { files, criteria }: { readonly files: number; readonly criteria: number }): string {
  const predicted = Array.from({ length: files }, (_, index) => `  - packages/kernel/src/file-${String(index)}.ts\n`).join("");
  const front = `format: 1\nid: ${id}\nrequest: ${request}\ntitle: ${MARKER} a story\ncomponent: kernel\npredicted_files:\n${predicted}`;
  const headings = Array.from({ length: criteria }, (_, index) => `### AC-${String(index + 1)} — ${MARKER}\nGiven a text\n\n`).join("");
  return `---\n${front}---\n## Acceptance criteria\n\n${headings}`;
}

/** Writes a request whose one story, `S-1`, has this size. */
export function writeRequest(checkout: string, request: string, size: { readonly files: number; readonly criteria: number }): void {
  write(checkout, `${requestFolder(request)}/request.md`, requestText(request));
  write(checkout, storyPath(request, "S-1"), storyText(request, "S-1", size));
}

/** Imports these checkouts into the fresh data folder of this home. */
export async function importCheckouts(home: string, checkouts: readonly string[]): Promise<void> {
  await runCore(home, "migrate");
  writeList(dataFolder(home), checkouts);
  await runCore(home, "import");
}

export function usageOf(run: Run): UsageDocument {
  try {
    return JSON.parse(run.stdout) as UsageDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}
