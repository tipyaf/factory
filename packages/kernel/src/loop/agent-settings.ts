import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { resolveAgentModels, type LoadedAgentSettings } from "../measure/models.ts";
import { loadPriceTables } from "../measure/pricing.ts";
import { readAgentSettings } from "../story/config.ts";

/** The settings of every agent, with exact model IDs as of `at` (an ISO date). */
export async function loadAgentSettings(root: string, at: string): Promise<LoadedAgentSettings> {
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const { tables, warnings } = await loadPriceTables(root, nodeFs);
  return resolveAgentModels(readAgentSettings(projectText), tables, warnings, at);
}
