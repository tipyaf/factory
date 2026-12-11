import { describe, expect, it } from "vitest";
import { syncDirty } from "../../../src/story/sync.ts";

const STORY = ".factory/requests/REQ-010/stories/S-1.md";
const GATES = ".factory/state/gates.jsonl";
const OLD = "## Behaviour\nOld.\n";
const NEW = "## Behaviour\nNew.\n";

function dirty(
  local: Readonly<Record<string, string | undefined>>,
  remote: Readonly<Record<string, string | undefined>>,
): string[] {
  return syncDirty({ changed: Object.keys(local), local, remote }).map((item) => {
    const path = (item as { path?: string; file?: string }).path ?? (item as { file?: string }).file ?? "";
    return `${item.code} ${path || item.message}`;
  });
}

describe("REQ-016/S-3 sync dirty files", () => {
  it("REQ-016/S-3/AC-4 accepts a changed file whose text equals the target's, and any state file", () => {
    expect(dirty({ [STORY]: NEW, [GATES]: '{"gate":"a"}\n' }, { [STORY]: NEW, [GATES]: undefined })).toEqual([]);
  });

  it("REQ-016/S-3/AC-4 refuses a changed file whose text differs from the target's or is absent there", () => {
    const differs = dirty({ [STORY]: NEW }, { [STORY]: OLD });
    expect(differs).toHaveLength(1);
    expect(differs[0]).toMatch(/^SYNC_DIRTY /);
    expect(differs[0]).toContain(STORY);
    const absent = dirty({ [STORY]: NEW }, { [STORY]: undefined });
    expect(absent).toHaveLength(1);
    expect(absent[0]).toContain(STORY);
  });

  it("REQ-016/S-3/AC-4 refuses a locally deleted file, even when the target lacks it too", () => {
    const deleted = dirty({ [STORY]: undefined }, { [STORY]: undefined });
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatch(/^SYNC_DIRTY /);
    expect(deleted[0]).toContain(STORY);
  });
});
