import { describe, expect, it } from "vitest";
import { parsePsLine } from "../../../src/story/schedule-ps.ts";

/** The literal samples of `ps -o pgid=,command= -p <pid>` of the story's Notes. */
const MAC_LAUNCHD = "    1 /sbin/launchd\n";
const MAC_DETACHED = "78318 /Users/u/.nvm/versions/node/v20.14.0/bin/node -e setTimeout(()=>{},20000) arg with spaces\n";
const LINUX_FX = "   4242 /usr/bin/node /home/runner/work/factory/fx.js schedule run\n";
const LINUX_SCRIPT = "/home/runner/work/factory/fx.js";

describe("parsePsLine", () => {
  it("REQ-033/S-9/AC-9 a line whose group is the pid and whose command holds the script is alive", () => {
    expect(parsePsLine(MAC_LAUNCHD, 1, "/sbin/launchd")).toBe("alive");
    expect(parsePsLine(MAC_DETACHED, 78318, "arg with spaces")).toBe("alive");
    expect(parsePsLine(MAC_DETACHED, 78318, "/Users/u/.nvm/versions/node/v20.14.0/bin/node -e")).toBe("alive");
    expect(parsePsLine(LINUX_FX, 4242, LINUX_SCRIPT)).toBe("alive");
  });

  it("REQ-033/S-9/AC-9 an empty output, another group or a command without the script is dead", () => {
    expect(parsePsLine("", 99999, LINUX_SCRIPT)).toBe("dead");
    expect(parsePsLine(MAC_DETACHED, 78319, "arg with spaces")).toBe("dead");
    expect(parsePsLine(LINUX_FX, 424, LINUX_SCRIPT)).toBe("dead");
    expect(parsePsLine(MAC_LAUNCHD, 1, LINUX_SCRIPT)).toBe("dead");
    expect(parsePsLine(LINUX_FX, 4242, "/home/runner/work/factory/other.js")).toBe("dead");
  });

  it("REQ-033/S-9/AC-9 a text with no command or no group number is dead", () => {
    expect(parsePsLine("78318", 78318, "fx.js")).toBe("dead");
    expect(parsePsLine("x node fx.js", 78318, "fx.js")).toBe("dead");
  });
});
