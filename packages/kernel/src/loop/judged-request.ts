import { acceptedFromWriter, requestAsJudged, withStoriesSection } from "../gate/notes-items.ts";
import { readSteps } from "../state/steps.ts";

/** The text of `request.md` for a verdict or an agent before the spec writer, without the spec writer's additions. */
export async function judgedRequest(root: string, request: string, requestText: string): Promise<string> {
  return requestAsJudged(requestText, acceptedFromWriter(await readSteps(root), request));
}

/** What a designer, planner or architect gets of `request.md`. */
export interface GivenRequest {
  /** The text in the prompt: the one the verdict on the agent's work reads. */
  readonly prompt: string;
  /** The file in the worktree: the same text, with the `Stories` section that `fx spec check` asks for. */
  readonly file: string;
}

export async function givenRequest(root: string, request: string, requestText: string): Promise<GivenRequest> {
  const prompt = await judgedRequest(root, request, requestText);
  return { prompt, file: withStoriesSection(prompt) };
}
