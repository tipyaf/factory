import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { BOX_MARKER, boxMarkerValid, boxStatusProblems, parseBoxStatus, recipeVersion } from "../../../src/check/box-host.ts";
import { inBox } from "../../../src/loop/box-host.ts";
import { readRunnerSettings } from "../../../src/story/runner-settings.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const HEALTHY_TEXT = [
  "recipe version : 3",
  "recipe started : 3",
  "firewall       : active",
  "node           : v24.11.1",
  "claude code    : 2.1.307 (Claude Code)",
  "bwrap          : bubblewrap 0.12.0",
  "userns (bwrap) : ok",
  "ollama (host) : not reachable (option off, Ollama not running, or not on the reach list)",
  "openrouter     : 200 in 0.31s",
  "sudo for dev   : no",
  "",
].join("\n");

const FAILING_PROBE_TEXT = [
  "recipe version : 3",
  "recipe started : 3",
  "firewall       : active",
  "bwrap          : bubblewrap 0.12.0",
  "userns (bwrap) : bwrap: setting up uid map: Permission denied",
  "bwrap: again",
  "FAIL",
  "sudo for dev   : no",
  "",
].join("\n");

type Facts = Readonly<Record<string, string>>;

function facts(box: string, change: Partial<Record<string, string>> = {}): Facts {
  return {
    "recipe version": box,
    "recipe started": box,
    firewall: "active",
    bwrap: "bubblewrap 0.12.0",
    "userns (bwrap)": "ok",
    "sudo for dev": "no",
    ...change,
  };
}

function codes(problems: readonly { readonly code: string }[]): string[] {
  return problems.map((problem) => problem.code);
}

describe("parseBoxStatus", () => {
  it("REQ-051/S-1/AC-1 reads the six labels of a healthy box", () => {
    expect(parseBoxStatus(HEALTHY_TEXT)).toEqual({
      "recipe version": "3",
      "recipe started": "3",
      firewall: "active",
      bwrap: "bubblewrap 0.12.0",
      "userns (bwrap)": "ok",
      "sudo for dev": "no",
    });
  });

  it("REQ-051/S-1/AC-1 splits a failing probe at its first colon and keeps the first bwrap line", () => {
    const read = parseBoxStatus(FAILING_PROBE_TEXT);
    expect(read["userns (bwrap)"]).toBe("bwrap: setting up uid map: Permission denied");
    expect(read["bwrap"]).toBe("bubblewrap 0.12.0");
  });
});

describe("boxStatusProblems", () => {
  it("REQ-051/S-1/AC-2 a healthy box at the repository's version has no problem", () => {
    expect(boxStatusProblems(facts("4"), 4)).toEqual([]);
  });

  it("REQ-051/S-1/AC-2 a box at none or lower is behind, and 10 is ahead of 4 as a number", () => {
    expect(codes(boxStatusProblems(facts("none"), 4))).toEqual(["BOX_BEHIND"]);
    expect(codes(boxStatusProblems(facts("3"), 4))).toEqual(["BOX_BEHIND"]);
    expect(codes(boxStatusProblems(facts("10"), 4))).toEqual(["BOX_AHEAD"]);
    // N-2: a newer recipe that started and failed leaves no record; the box is ahead all the same.
    const startedCases: [string, string, string[]][] = [
      ["none", "8", ["BOX_AHEAD"]],
      ["6", "8", ["BOX_AHEAD"]],
      ["none", "7", ["BOX_BEHIND"]],
      ["7", "none", []],
      ["7", "", ["BOX_STATUS_UNREADABLE"]],
    ];
    for (const [box, started, expected] of startedCases) {
      expect({ box, started, codes: codes(boxStatusProblems(facts(box, { "recipe started": started }), 7)) }).toEqual({ box, started, codes: expected });
    }
  });

  it("REQ-051/S-1/AC-2 gives every problem in order, and an empty bwrap value is too old", () => {
    const bad = facts("3", { firewall: "inactive", bwrap: "bubblewrap 0.9.0", "userns (bwrap)": "x", "sudo for dev": "YES-BAD" });
    expect(codes(boxStatusProblems(bad, 4))).toEqual(["BOX_BEHIND", "BOX_FIREWALL", "BOX_BWRAP_OLD", "BOX_USERNS", "BOX_SUDO"]);
    expect(codes(boxStatusProblems(facts("4", { bwrap: "" }), 4))).toEqual(["BOX_BWRAP_OLD"]);
  });

  it("REQ-051/S-1/AC-2 reads the repository's version from one RECIPE_VERSION line only", () => {
    expect(recipeVersion("# the box recipe\nRECIPE_VERSION=4\nPNPM=10.0.0\n")).toEqual({ version: 4 });
    for (const text of ["RECIPE_VERSION=4\nRECIPE_VERSION=4\n", "PNPM=10.0.0\n"]) {
      const read = recipeVersion(text);
      expect("problems" in read ? codes(read.problems) : read).toEqual(["BOX_VERSIONS_INVALID"]);
    }
  });
});

describe("boxMarkerValid", () => {
  const ROOT_FILE = { type: "file", uid: 0, mode: 0o644 } as const;

  it("REQ-051/S-1/AC-5 a root-owned regular file not writable by group or others marks a box on linux", () => {
    expect(BOX_MARKER).toBe("/etc/factory-box/box");
    expect(boxMarkerValid(ROOT_FILE, "linux")).toBe(true);
  });

  it("REQ-051/S-1/AC-5 any other platform, owner, write bit or kind is not a marker", () => {
    expect(boxMarkerValid(ROOT_FILE, "darwin")).toBe(false);
    expect(boxMarkerValid({ ...ROOT_FILE, uid: 1000 }, "linux")).toBe(false);
    expect(boxMarkerValid({ ...ROOT_FILE, mode: 0o664 }, "linux")).toBe(false);
    expect(boxMarkerValid({ ...ROOT_FILE, mode: 0o646 }, "linux")).toBe(false);
    expect(boxMarkerValid({ ...ROOT_FILE, type: "link" }, "linux")).toBe(false);
    expect(boxMarkerValid({ ...ROOT_FILE, type: "dir" }, "linux")).toBe(false);
    expect(boxMarkerValid(null, "linux")).toBe(false);
  });
});

describe("inBox", () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("REQ-051/S-1/AC-5 a missing path and a file the test user owns are not a box", async () => {
    dir = await mkdtemp(join(tmpdir(), "fx-box-marker-"));
    const owned = join(dir, "box");
    await writeFile(owned, "");
    await chmod(owned, 0o644);
    expect(await inBox(join(dir, "missing"))).toBe(false);
    expect(await inBox(owned)).toBe(false);
  });
});

describe("the memory of the box template", () => {
  // Linux keeps a part of the machine's memory for itself: a box of 10240 MiB shows 9923 MiB to programs (measured 2027-01-01).
  const KEPT_BY_LINUX_MIB = 320;

  it("A2-O-14 holds the default number of container runs at their default memory", async () => {
    const template = parse(await readFile(join(repoRoot, "box/lima/factory.yaml"), "utf8")) as { memory: string };
    const gib = Number(/^(\d+)GiB$/.exec(template.memory)?.[1]);
    const { container } = readRunnerSettings("").settings;
    expect(gib * 1024 - KEPT_BY_LINUX_MIB).toBeGreaterThanOrEqual((container.maxRuns * container.memoryBytes) / 1_048_576);
  });
});
