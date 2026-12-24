import { describe, expect, it } from "vitest";
import { type CommandProfileInput, commandProfile } from "../../../src/story/sandbox.ts";

/**
 * The fixed rules of the profile, written by hand: the one exception to the behaviour-first rule (REQ-034/S-3/AC-5).
 * It proves neither that the profile is sufficient (the host tests do) nor minimal; it makes any change to what a
 * sandboxed command may do show in this table's diff.
 */
const FIXED = [
  "(version 1)",
  "(deny default)",
  "(allow process-exec)",
  "(allow process-fork)",
  "(allow process-info* (target same-sandbox))",
  "(allow signal (target same-sandbox))",
  "(allow mach-priv-task-port (target same-sandbox))",
  "(allow user-preference-read)",
  "(allow mach-lookup" +
    ' (global-name "com.apple.system.logger")' +
    ' (global-name "com.apple.logd")' +
    ' (global-name "com.apple.system.notification_center")' +
    ' (global-name "com.apple.system.opendirectoryd.libinfo")' +
    ' (global-name "com.apple.system.opendirectoryd.membership")' +
    ' (global-name "com.apple.bsd.dirhelper")' +
    ' (global-name "com.apple.distributed_notifications@Uv3")' +
    ' (global-name "com.apple.FontObjectsServer")' +
    ' (global-name "com.apple.fonts")' +
    ' (global-name "com.apple.lsd.mapdb")' +
    ' (global-name "com.apple.PowerManagement.control")' +
    ' (global-name "com.apple.coreservices.launchservicesd"))',
  "(allow ipc-posix-shm)",
  "(allow ipc-posix-sem)",
  "(allow iokit-open" +
    ' (iokit-registry-entry-class "IOSurfaceRootUserClient")' +
    ' (iokit-registry-entry-class "RootDomainUserClient")' +
    ' (iokit-user-client-class "IOSurfaceSendRight"))',
  "(allow iokit-get-properties)",
  "(allow system-socket (require-all (socket-domain AF_SYSTEM) (socket-protocol 2)))",
  "(allow sysctl-read" +
    ' (sysctl-name-prefix "hw.")' +
    ' (sysctl-name-prefix "machdep.")' +
    ' (sysctl-name-prefix "kern.proc.pgrp.")' +
    ' (sysctl-name-prefix "kern.proc.pid.")' +
    ' (sysctl-name "kern.argmax")' +
    ' (sysctl-name "kern.bootargs")' +
    ' (sysctl-name "kern.hostname")' +
    ' (sysctl-name "kern.maxfiles")' +
    ' (sysctl-name "kern.maxfilesperproc")' +
    ' (sysctl-name "kern.maxproc")' +
    ' (sysctl-name "kern.ngroups")' +
    ' (sysctl-name "kern.osproductversion")' +
    ' (sysctl-name "kern.osrelease")' +
    ' (sysctl-name "kern.ostype")' +
    ' (sysctl-name "kern.osvariant_status")' +
    ' (sysctl-name "kern.osversion")' +
    ' (sysctl-name "kern.secure_kernel")' +
    ' (sysctl-name "kern.usrstack64")' +
    ' (sysctl-name "kern.version")' +
    ' (sysctl-name "kern.proc.all")' +
    ' (sysctl-name "vm.loadavg")' +
    ' (sysctl-name "sysctl.proc_cputype")' +
    ' (sysctl-name "security.mac.lockdown_mode_state")' +
    ' (sysctl-name "kern.tcsm_available")' +
    ' (sysctl-name "kern.tcsm_enable")' +
    ' (sysctl-name "kern.willshutdown"))',
  '(allow sysctl-write (sysctl-name "kern.tcsm_enable"))',
  "(allow file-ioctl" +
    ' (literal "/dev/null")' +
    ' (literal "/dev/zero")' +
    ' (literal "/dev/random")' +
    ' (literal "/dev/urandom")' +
    ' (literal "/dev/tty")' +
    ' (literal "/dev/dtracehelper"))',
  "(allow pseudo-tty)",
  "(allow file-read*)",
  '(deny file-read* (subpath "/Users/u") (subpath "/private/var/folders") (subpath "/private/tmp/claude-501"))',
];

const DEVICES = '(literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (regex #"^/dev/fd/[0-9]+$") (regex #"^/dev/ttys[0-9]+$")';

function lines(input: Omit<CommandProfileInput, "home" | "uid">): string[] {
  return commandProfile({ home: "/Users/u", uid: 501, ...input }).split("\n");
}

describe("REQ-034/S-3 the command profile", () => {
  it("REQ-034/S-3/AC-5 is the fixed table, then the given paths' rules, each on its own line, ending with one newline", () => {
    expect(lines({ readablePaths: ["/r/lib"], writablePaths: ["/w/job"] })).toEqual([
      ...FIXED,
      '(allow file-read* (subpath "/w/job") (subpath "/r/lib"))',
      '(allow file-read-metadata (literal "/w") (literal "/r"))',
      `(allow file-write* (subpath "/w/job") ${DEVICES})`,
      "",
    ]);
  });

  it("REQ-034/S-3/AC-5 opens no folder above when no path is given, and never `.` above a relative path", () => {
    expect(lines({ readablePaths: [], writablePaths: [] })).toEqual([...FIXED, "(allow file-read* )", `(allow file-write*  ${DEVICES})`, ""]);
    expect(lines({ readablePaths: ["rel/x"], writablePaths: [] })).toEqual([
      ...FIXED,
      '(allow file-read* (subpath "rel/x"))',
      '(allow file-read-metadata (literal "rel"))',
      `(allow file-write*  ${DEVICES})`,
      "",
    ]);
  });

  it("REQ-034/S-3/AC-5 names each folder above once, nearest first", () => {
    const metadata = lines({ readablePaths: ["/r/lib/x", "/w/y"], writablePaths: ["/w/job"] }).filter((line) => line.startsWith("(allow file-read-metadata"));
    expect(metadata).toEqual(['(allow file-read-metadata (literal "/w") (literal "/r/lib") (literal "/r"))']);
  });
});

function writeDenials(writablePaths: readonly string[], protectedPaths?: readonly string[]): string[] {
  const input = protectedPaths === undefined ? { writablePaths } : { writablePaths, protectedPaths };
  return lines({ readablePaths: [], ...input }).filter((line) => line.startsWith("(deny file-write"));
}

describe("REQ-034/S-3 the protected paths", () => {
  it("REQ-034/S-3/AC-6 denies writes to each protected path and unlinks of the folders between it and its writable path", () => {
    expect(writeDenials(["/w"], ["/w/a/.git"])).toEqual([
      '(deny file-write* (literal "/w/a/.git") (subpath "/w/a/.git"))',
      '(deny file-write-unlink file-write-create (literal "/w/a"))',
    ]);
    expect(writeDenials(["/w"], ["/w/a/.git", "/w/a/hooks", "/w/b/.git"])).toEqual([
      '(deny file-write* (literal "/w/a/.git") (subpath "/w/a/.git") (literal "/w/a/hooks") (subpath "/w/a/hooks") (literal "/w/b/.git") (subpath "/w/b/.git"))',
      '(deny file-write-unlink file-write-create (literal "/w/a") (literal "/w/b"))',
    ]);
  });

  it("REQ-034/S-3/AC-6 has no unlink rule without a folder strictly inside a writable path, and no rule without a protected path", () => {
    expect(writeDenials(["/w"], ["/w"])).toEqual(['(deny file-write* (literal "/w") (subpath "/w"))']);
    expect(writeDenials(["/w"], ["/x/.git"])).toEqual(['(deny file-write* (literal "/x/.git") (subpath "/x/.git"))']);
    expect(writeDenials(["/w"], [])).toEqual([]);
    expect(writeDenials(["/w"])).toEqual([]);
  });

  it("REQ-034/S-3/AC-6 a protected path under the writable root names no unlink folder", () => {
    expect(writeDenials(["/"], ["//b", "//"])).toEqual(['(deny file-write* (literal "//b") (subpath "//b") (literal "//") (subpath "//"))']);
  });
});

describe("the folder a command runs in (hotfix after checkpoint A2)", () => {
  const paths = { readablePaths: [], writablePaths: ["/w/s"], protectedPaths: ["/w/s/.git"] };

  it("may not be moved, removed or replaced, by a rule on the folder alone, after the rule that opens it", () => {
    const text = lines({ ...paths, workdir: "/w/s" });
    const rule = '(deny file-write-unlink file-write-create (literal "/w/s"))';
    expect(text.filter((line) => line === rule)).toHaveLength(1);
    expect(text.indexOf(rule)).toBeGreaterThan(text.findIndex((line) => line.startsWith("(allow file-write* ")));
    expect(text.filter((line) => line !== rule)).toEqual(lines(paths));
  });
});
