import type { Problem } from "@factory/kernel/src/spec/read.ts";
import { describe, expect, it } from "vitest";
import { type EntryFacts, lockProblems, socketEntryProblems, socketPathProblems } from "../../../src/rules/socket.ts";

const FOLDER = "/home/user/.local/share/factory";
const SOCKET: EntryFacts = { path: `${FOLDER}/api.sock`, kind: "socket", mode: 0o600, links: 1 };
const LOCK: EntryFacts = { path: `${FOLDER}/serve.lock`, kind: "file", mode: 0o600, links: 1 };

function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

/** A path of exactly this number of bytes, that starts with `start`. */
function pathOf(bytes: number, start = "/"): string {
  return start + "a".repeat(bytes - Buffer.byteLength(start));
}

describe("REQ-060/S-5 the judgements of the socket", () => {
  it("REQ-060/S-5/AC-1 a socket path is refused over 103 bytes, counted in bytes and not in characters", () => {
    const [fits, long] = [pathOf(103, "/é"), pathOf(104, "/é")];
    expect([Buffer.byteLength(long), long.length]).toEqual([104, 103]);
    for (const path of [pathOf(103), fits]) expect(socketPathProblems(path), path).toEqual([]);
    for (const path of [pathOf(104), long]) expect(codesOf(socketPathProblems(path)), path).toEqual(["SOCKET_PATH_LONG"]);
  });

  it("REQ-060/S-5/AC-1 only no entry or a socket leaves the place of the socket free", () => {
    for (const entry of [null, SOCKET, { ...SOCKET, mode: 0o640 }, { ...SOCKET, links: 2 }]) {
      expect(socketEntryProblems(entry), JSON.stringify(entry)).toEqual([]);
    }
    for (const kind of ["file", "link", "other"] as const) {
      expect(codesOf(socketEntryProblems({ ...SOCKET, kind })), kind).toEqual(["SOCKET_PATH_OCCUPIED"]);
    }
  });

  it("REQ-060/S-5/AC-1 only no entry or a private file with one name may be the lock", () => {
    for (const entry of [null, LOCK]) expect(lockProblems(entry), JSON.stringify(entry)).toEqual([]);
    // A folder is of the kind `other`.
    const changes: readonly Partial<EntryFacts>[] = [{ kind: "link" }, { kind: "other" }, { kind: "socket" }, { links: 2 }, { mode: 0o640 }, { mode: 0o604 }];
    for (const change of changes) {
      const problems = lockProblems({ ...LOCK, ...change });
      expect(codesOf(problems), JSON.stringify(change)).toEqual(["LOCK_UNSAFE"]);
      expect(problems[0]?.path, JSON.stringify(change)).toBe(LOCK.path);
    }
  });
});
