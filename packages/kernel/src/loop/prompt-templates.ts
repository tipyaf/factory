import { readdir, readFile } from "node:fs/promises";

const FOLDER = new URL("../../playbooks/prompts/", import.meta.url);

/** Every prompt template of `playbooks/prompts/` by name, the file name without `.md`. */
export async function promptTemplates(): Promise<Record<string, string>> {
  const templates: Record<string, string> = {};
  for (const file of (await readdir(FOLDER)).sort()) {
    if (file.endsWith(".md")) templates[file.slice(0, -".md".length)] = await readFile(new URL(file, FOLDER), "utf8");
  }
  return templates;
}
