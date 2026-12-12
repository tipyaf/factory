import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FOLDER = fileURLToPath(new URL("../../playbooks/prompts/", import.meta.url));

/** The repository's prompt templates by name, read as input data for unit tests (REQ-021/S-1); empty while the folder does not exist. */
export function repoTemplates(): Readonly<Record<string, string>> {
  if (!existsSync(FOLDER)) return {};
  const templates: Record<string, string> = {};
  for (const file of readdirSync(FOLDER).sort()) {
    if (file.endsWith(".md")) templates[file.slice(0, -".md".length)] = readFileSync(`${FOLDER}${file}`, "utf8");
  }
  return templates;
}
