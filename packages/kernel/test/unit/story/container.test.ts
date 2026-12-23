import { describe, expect, it } from "vitest";
import type { Problem } from "../../../src/spec/read.ts";
import { containerProblems, type ContainerFacts } from "../../../src/story/container.ts";

const CHECKOUT = "/home/u/factory";
const WORKTREE = "/home/u/factory.worktrees/REQ-010-S-1";
const PODMAN = { path: "/usr/bin/podman", uid: 0, mode: 0o100755, file: true };

const GOOD: ContainerFacts = { platform: "linux", podman: PODMAN, checkout: CHECKOUT, workdir: { path: WORKTREE, real: WORKTREE } };

function codes(change: Partial<ContainerFacts>): string[] {
  return containerProblems({ ...GOOD, ...change }).map((item: Problem) => item.code);
}

describe("REQ-061/S-2 the refusals of a container", () => {
  it("REQ-061/S-2/AC-1 canary: each fact that is not good refuses the container by its own code", () => {
    expect(codes({})).toEqual([]);
    expect(codes({ platform: "darwin", podman: null })).toEqual(["CONTAINER_PLATFORM"]);

    const podmans: readonly ContainerFacts["podman"][] = [
      null,
      { ...PODMAN, path: "/usr/local/bin/podman" },
      { ...PODMAN, uid: 1000 },
      { ...PODMAN, mode: 0o100775 },
      { ...PODMAN, mode: 0o100757 },
    ];
    for (const podman of podmans) expect(codes({ podman }), JSON.stringify(podman)).toEqual(["CONTAINER_PODMAN"]);

    const workdirs: readonly ContainerFacts["workdir"][] = [
      { path: CHECKOUT, real: CHECKOUT },
      { path: "/home/u/link/REQ-010-S-1", real: WORKTREE },
      { path: WORKTREE, real: null },
    ];
    for (const workdir of workdirs) expect(codes({ workdir }), JSON.stringify(workdir)).toEqual(["CONTAINER_WORKDIR"]);
  });
});
