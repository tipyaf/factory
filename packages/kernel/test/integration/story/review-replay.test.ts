// needs-macos (fails on Linux): it starts the sandbox of the commands
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

interface Replay {
  readonly exitCode: number;
  readonly timedOut: boolean;
}

type ReplayProof = (command: string, worktree: string, root: string) => Promise<Replay>;

async function loadReplayProof(): Promise<ReplayProof> {
  const module = (await import("../../../src/loop/review.ts")) as unknown as { readonly replayProof: ReplayProof };
  return module.replayProof;
}

describe("REQ-011/S-2 replay a proof", () => {
  it("REQ-011/S-2/AC-3 runs the command from the worktree", async () => {
    const replayProof = await loadReplayProof();
    const worktree = await mkdtemp(join(tmpdir(), "fx-replay-"));
    try {
      await writeFile(join(worktree, "x.txt"), "here\n");
      expect(await replayProof("test -e x.txt", worktree, worktree)).toEqual({ exitCode: 0, timedOut: false });
      expect(await replayProof("test ! -e x.txt", worktree, worktree)).toEqual({ exitCode: 1, timedOut: false });
    } finally {
      await rm(worktree, { recursive: true, force: true });
    }
  });
});
