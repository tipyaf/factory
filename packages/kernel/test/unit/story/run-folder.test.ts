import { constants } from "node:fs";
import { describe, expect, it } from "vitest";
import { folderOpenFlags, openFolderPath, removalWarning, unlockMayHelp } from "../../../src/story/run-folder.ts";

/** The flag of macOS that refuses a link in any part of a path; it is no flag of Linux. */
const NO_LINK_ANYWHERE = 0x20000000;
const PATH = "/private/tmp/fx-agent-abc";

/** Whether every bit of `flag` is in `flags`. */
function has(flags: number, flag: number): boolean {
  return (flags & flag) === flag;
}

describe("REQ-071/S-1 the decisions of the removal of a run folder, for both platforms", () => {
  it("refuses a link in any part of the path on macOS", () => {
    const flags = folderOpenFlags("darwin");
    expect(has(flags, NO_LINK_ANYWHERE)).toBe(true);
    // macOS refuses the two flags together
    expect(has(flags, constants.O_NOFOLLOW)).toBe(false);
  });

  it("refuses a link as the last name on Linux", () => {
    const flags = folderOpenFlags("linux");
    expect(has(flags, constants.O_NOFOLLOW)).toBe(true);
    expect(has(flags, NO_LINK_ANYWHERE)).toBe(false);
  });

  it.each(["darwin", "linux"])("opens a folder only, to read, without waiting, on %s", (platform) => {
    const flags = folderOpenFlags(platform);
    expect(has(flags, constants.O_DIRECTORY)).toBe(true);
    expect(has(flags, constants.O_NONBLOCK)).toBe(true);
    expect(flags & (constants.O_WRONLY | constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC)).toBe(0);
  });

  it("reaches the open folder by its path on macOS, and through its descriptor on Linux", () => {
    expect(openFolderPath("darwin", 12, PATH)).toBe(PATH);
    expect(openFolderPath("linux", 12, PATH)).toBe("/proc/self/fd/12");
  });

  it.each([
    ["EACCES", true],
    ["EPERM", true],
    ["EBUSY", false],
    ["ENOTEMPTY", false],
    [undefined, false],
  ])("after a removal that failed with %s, unlocking may help: %s", (code, expected) => {
    expect(unlockMayHelp(code)).toBe(expected);
  });

  it("names the folder and the code in one line, also when the error has no code", () => {
    expect(removalWarning(PATH, "EBUSY")).toBe(`warning: the run folder ${PATH} cannot be removed (EBUSY); remove it by hand\n`);
    expect(removalWarning(PATH, undefined)).toBe(`warning: the run folder ${PATH} cannot be removed (unknown error); remove it by hand\n`);
  });
});
