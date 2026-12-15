import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord } from "../state/records.ts";
import { compareUpstream } from "./fingerprint.ts";

export interface StoriesGatedInput {
  /** Request ID, `REQ-nnn`. */
  readonly request: string;
  /** Story IDs of the request, `S-<n>`, in number order. */
  readonly stories: readonly string[];
  readonly records: readonly GateRecord[];
  /** Fingerprints of the files as they are now, `undefined` for a file that is gone. */
  readonly current: Readonly<Record<string, string | undefined>>;
}

/** The problems of a request whose stories are not all gated at `specs` with unchanged files. Pure. */
export function storiesGated(input: StoriesGatedInput): Problem[] {
  const folder = `.factory/requests/${input.request}`;
  if (input.stories.length === 0) {
    return [{ ...problem("REQUEST_NO_STORIES", `${input.request} has no story file`, 1), path: `${folder}/request.md` }];
  }
  const problems: Problem[] = [];
  for (const story of input.stories) {
    const latest = input.records.findLast((record) => record.stage === "specs" && record.target === `${input.request}/${story}`);
    if (latest?.result !== "pass") {
      problems.push({ ...problem("STORY_NOT_GATED", `${story} has no passing specs gate`, 1), path: `${folder}/stories/${story}.md` });
    } else {
      problems.push(...compareUpstream(latest.fingerprints, input.current));
    }
  }
  return problems;
}
