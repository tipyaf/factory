import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { parseSpecText } from "../spec/read.ts";
import { checkStorySource } from "../spec/story.ts";
import { readLoopConfig, type LoopConfig } from "../story/config.ts";
import { storyNames, type StoryNames } from "../story/workspace.ts";

/** What every step needs to know about one story, read from the main checkout. */
export interface StoryContext {
  /** The main checkout. */
  readonly root: string;
  readonly target: string;
  readonly names: StoryNames;
  readonly config: LoopConfig;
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
  /** Path of the story's component, relative to the root, for example `packages/kernel`. */
  readonly componentPath: string;
}

export async function openStory(root: string, target: string): Promise<StoryContext | Problem[]> {
  const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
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
    storyPath,
    storyText,
    dependsOn: (summary?.dependsOn ?? []).map((cited) => `${names.request}/${cited.id}`),
    rules: (summary?.rules ?? []).map((cited) => cited.id),
    criteria: (summary?.criteria ?? []).map((criterion) => `${target}/AC-${String(criterion.number)}`),
    predictedFiles: Array.isArray(predicted) ? predicted.filter((item): item is string => typeof item === "string") : [],
    componentPath: config.components[component]?.path ?? "",
  };
}
