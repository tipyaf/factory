import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { parseSpecText } from "../spec/read.ts";
import { checkStorySource, storyKind, type StoryKind } from "../spec/story.ts";
import { readCostCaps,readLoopConfig, type AgentSetting, type LoopConfig } from "../story/config.ts";
import { storyNames, type StoryNames } from "../story/workspace.ts";
import { loadAgentSettings } from "./agent-settings.ts";

/** What every step needs to know about one story, read from the main checkout. */
export interface StoryContext {
  /** The main checkout. */
  readonly root: string;
  readonly target: string;
  readonly names: StoryNames;
  readonly config: LoopConfig;
  /** Agent name → model and effort (ADR-0063). */
  readonly agents: Readonly<Record<string, AgentSetting>>;
  /** Story file path, relative to the root. */
  readonly storyPath: string;
  readonly storyText: string;
  /** Full IDs of the stories it depends on. */
  readonly dependsOn: readonly string[];
  /** Rule IDs it cites. */
  readonly rules: readonly string[];
  /** Full AC IDs, `REQ-010/S-1/AC-1`. */
  readonly criteria: readonly string[];
  readonly predictedFiles: readonly string[];
  /** `tests` for a test-only story (REQ-016/S-6). */
  readonly kind: StoryKind;
  /** Path of the story's component, relative to the root, for example `packages/kernel`. */
  readonly componentPath: string;
}

export async function openStory(root: string, target: string): Promise<StoryContext | Problem[]> {
  const projectText = (await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "";
  const config = readLoopConfig(projectText);
  const agents = await loadAgentSettings(root, new Date().toISOString());
  const caps = readCostCaps(projectText);
  // A file that does not parse is already among the agents' problems.
  if (!agents.ok) return [...agents.problems, ...caps.problems.filter((item) => item.code !== "PROJECT_INVALID")];
  if (caps.problems.length > 0) return [...caps.problems];
  const names = storyNames(target, root);
  const storyPath = `.factory/requests/${names.request}/stories/${names.story}.md`;
  const storyText = await nodeFs.readText(join(root, storyPath));
  if (storyText === undefined) return [problem("STORY_NOT_FOUND", `${storyPath} does not exist`, 1)];
  const summary = checkStorySource({ fileName: `${names.story}.md`, requestFolder: names.request, text: storyText }).summary;
  const read = parseSpecText(storyText);
  const predicted = read.ok ? read.file.frontMatter["predicted_files"] : undefined;
  const component = summary?.component?.id ?? "";
  return {
    root,
    target,
    names,
    config,
    agents: agents.settings,
    storyPath,
    storyText,
    dependsOn: (summary?.dependsOn ?? []).map((cited) => `${names.request}/${cited.id}`),
    rules: (summary?.rules ?? []).map((cited) => cited.id),
    criteria: (summary?.criteria ?? []).map((criterion) => `${target}/AC-${String(criterion.number)}`),
    predictedFiles: Array.isArray(predicted) ? predicted.filter((item): item is string => typeof item === "string") : [],
    kind: storyKind(read.ok ? read.file.frontMatter["kind"] : undefined),
    componentPath: config.components[component]?.path ?? "",
  };
}
