import { describe, expect, it } from "vitest";
import {
  groupId,
  groupMembers,
  groupProblems,
  openedProblems,
  statusRequest,
  tokenProblems,
} from "../../../src/check/box-status.ts";

const UNSAFE = "BOX_TOKEN_UNSAFE";
const ETC = "/etc";
const BOX = "/etc/factory-box";
const SECRETS = "/etc/factory-box/secrets";
const FILE = "/etc/factory-box/secrets/status-token";
const EXPECTED = { uid: 0, gid: 990 };

type EntryType = "dir" | "file" | "link" | "other" | "missing";

interface Entry {
  readonly path: string;
  readonly type: EntryType;
  readonly uid: number;
  readonly gid: number;
  readonly mode: number;
  readonly nlink: number;
}

const VALID: readonly Entry[] = [
  { path: ETC, type: "dir", uid: 0, gid: 0, mode: 0o755, nlink: 2 },
  { path: BOX, type: "dir", uid: 0, gid: 0, mode: 0o755, nlink: 2 },
  { path: SECRETS, type: "dir", uid: 0, gid: 990, mode: 0o750, nlink: 2 },
  { path: FILE, type: "file", uid: 0, gid: 990, mode: 0o440, nlink: 1 },
];

/** AC-1's facts with the entry at `path` changed by `change`. */
function changed(path: string, change: Partial<Entry>): readonly Entry[] {
  expect(VALID.map((entry) => entry.path)).toContain(path);
  return VALID.map((entry) => (entry.path === path ? { ...entry, ...change } : entry));
}

/** The problems as code and message only. */
function plain(problems: readonly { readonly code: string; readonly message: string }[]): readonly object[] {
  return problems.map((problem) => ({ code: problem.code, message: problem.message }));
}

const CHECKED = { path: FILE, dev: 1, ino: 10, type: "file" as const };

const PW =
  "root:x:0:0::/root:/bin/bash\nci:x:989:989::/var/lib/factory-ci:/usr/sbin/nologin\ndev:x:1000:1000::/home/dev:/bin/bash\n";
const PW_DEV_IN_GROUP = PW.replace("dev:x:1000:1000:", "dev:x:1000:990:");
const GROUP_PROBLEM = { code: UNSAFE, message: "group factory-ci must exist and hold only ci" };

describe("tokenProblems, openedProblems and the factory-ci group", () => {
  it("REQ-048/S-2/AC-1 accepts the root-owned 440 file of group factory-ci, an unchanged descriptor and a group of only ci", () => {
    expect(tokenProblems(VALID, EXPECTED)).toEqual([]);
    expect(openedProblems(CHECKED, { dev: 1, ino: 10, type: "file", nlink: 1 })).toEqual([]);
    expect(groupId("root:x:0:\nfactory-ci:x:990:ci\n", "factory-ci")).toBe(990);
    const members = groupMembers("factory-ci:x:990:ci\n", PW, "factory-ci");
    expect(members).toEqual(["ci"]);
    expect(groupProblems(members)).toEqual([]);
  });

  it("REQ-048/S-2/AC-1 refuses each changed entry with exactly one problem, the missing file with only BOX_TOKEN_MISSING", () => {
    const cases: readonly (readonly [string, readonly Entry[], readonly object[]])[] = [
      ["b", changed(FILE, { mode: 0o400 }), [{ code: UNSAFE, message: `${FILE} mode 400 is not 440` }]],
      [
        "c",
        changed(FILE, { type: "missing" }),
        [
          {
            code: "BOX_TOKEN_MISSING",
            message: `${FILE} does not exist; the user installs the status token (REQ-048 runbook)`,
          },
        ],
      ],
      ["d", changed(SECRETS, { type: "link", uid: 1000, mode: 0o777 }), [{ code: UNSAFE, message: `${SECRETS} is a link` }]],
      ["e", changed(FILE, { uid: 1000 }), [{ code: UNSAFE, message: `${FILE} is not owned by uid 0` }]],
      ["f", changed(FILE, { gid: 1000 }), [{ code: UNSAFE, message: `${FILE} is not in group 990` }]],
      ["g", changed(FILE, { mode: 0o444 }), [{ code: UNSAFE, message: `${FILE} mode 444 is not 440` }]],
      ["h", changed(SECRETS, { mode: 0o755 }), [{ code: UNSAFE, message: `${SECRETS} mode 755 lets others in` }]],
      ["i", changed(BOX, { mode: 0o777 }), [{ code: UNSAFE, message: `${BOX} is writable by group or others` }]],
      ["j", changed(FILE, { type: "other" }), [{ code: UNSAFE, message: `${FILE} is not a regular file` }]],
      ["m", changed(FILE, { nlink: 2 }), [{ code: UNSAFE, message: `${FILE} has 2 links` }]],
    ];
    for (const [name, facts, problems] of cases) {
      expect(plain(tokenProblems(facts, EXPECTED)), name).toEqual(problems);
    }
  });

  it("REQ-048/S-2/AC-1 refuses a descriptor whose inode changed or that has a second link", () => {
    expect(plain(openedProblems(CHECKED, { dev: 1, ino: 11, type: "file", nlink: 1 })), "l").toEqual([
      { code: UNSAFE, message: `${FILE} changed while it was read` },
    ]);
    expect(plain(openedProblems(CHECKED, { dev: 1, ino: 10, type: "file", nlink: 2 })), "n").toEqual([
      { code: UNSAFE, message: `${FILE} has 2 links` },
    ]);
  });

  it("REQ-048/S-2/AC-1 refuses a missing group factory-ci and any member other than ci", () => {
    expect(groupId("root:x:0:\n", "factory-ci")).toBeNull();
    const p = groupMembers("factory-ci:x:990:ci,dev\n", PW, "factory-ci");
    const q = groupMembers("factory-ci:x:990:ci\n", PW_DEV_IN_GROUP, "factory-ci");
    const r = groupMembers("root:x:0:\n", PW, "factory-ci");
    expect(p, "p").toEqual(["ci", "dev"]);
    expect(q, "q").toEqual(["ci", "dev"]);
    expect(r, "r").toBeNull();
    for (const [name, members] of [["p", p], ["q", q], ["r", r], ["empty", []]] as const) {
      expect(plain(groupProblems(members)), name).toEqual([GROUP_PROBLEM]);
    }
    // Every /etc/group line giving gid 990 adds its members (initgroups), whatever its name or rank.
    const second = groupMembers("factory-ci:x:990:ci\nfactory-ci:x:990:dev\n", PW, "factory-ci");
    const alias = groupMembers("factory-ci:x:990:ci\nother:x:990:dev\n", PW, "factory-ci");
    expect(plain(groupProblems(second)), "second factory-ci line").toEqual([GROUP_PROBLEM]);
    expect(plain(groupProblems(alias)), "another group of gid 990").toEqual([GROUP_PROBLEM]);
    // An empty gid is no gid (not root), and a gid groupId reads must be the one groupMembers checks.
    expect(groupId("factory-ci:x::ci\n", "factory-ci"), "empty gid").toBeNull();
    const padded = "factory-ci:x:0990:ci\n";
    const paddedSafe =
      groupId(padded, "factory-ci") === null ||
      groupProblems(groupMembers(padded, PW_DEV_IN_GROUP, "factory-ci")).length > 0;
    expect(paddedSafe, "gid 0990 with dev's primary gid 990").toBe(true);
  });
});

const REPO = { owner: "tipyaf", repo: "factory" };
const SHA = "0123456789abcdef0123456789abcdef01234567";
const TOKEN = `github_pat_${"A".repeat(82)}`;
const STATUS = { state: "success", context: "factory-box/gate", description: "6 checks passed on main 5823561" };

describe("statusRequest", () => {
  it("REQ-048/S-2/AC-4 builds the exact POST of the commit status, keys in order, redirects refused", () => {
    const result = statusRequest(REPO, SHA, STATUS, TOKEN) as Record<string, unknown>;
    expect(result["problems"]).toBeUndefined();
    expect(result["url"]).toBe(`https://api.github.com/repos/tipyaf/factory/statuses/${SHA}`);
    const init = result["init"] as Record<string, unknown>;
    expect(Object.keys(init)).toEqual(["method", "redirect", "headers", "body"]);
    expect(init).toEqual({
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "factory-box-ci",
      },
      body: '{"state":"success","context":"factory-box/gate","description":"6 checks passed on main 5823561"}',
    });
    expect(Object.keys(init["headers"] as object)).toEqual([
      "authorization",
      "accept",
      "x-github-api-version",
      "content-type",
      "user-agent",
    ]);
  });

  it("REQ-048/S-2/AC-4 refuses each invalid field with BOX_STATUS_INVALID naming it, and builds no request", () => {
    const cases: readonly (readonly [string, readonly unknown[]])[] = [
      ["description", [REPO, SHA, { ...STATUS, description: "d".repeat(141) }, TOKEN]],
      ["description", [REPO, SHA, { ...STATUS, description: "line one\nline two" }, TOKEN]],
      ["context", [REPO, SHA, { ...STATUS, context: "factory-box/Gate" }, TOKEN]],
      ["context", [REPO, SHA, { ...STATUS, context: "factory-box/../x" }, TOKEN]],
      ["context", [REPO, SHA, { ...STATUS, context: "ci/gate" }, TOKEN]],
      ["sha", [REPO, SHA.slice(0, 39), STATUS, TOKEN]],
      ["state", [REPO, SHA, { ...STATUS, state: "ok" }, TOKEN]],
      ["owner", [{ ...REPO, owner: "a/b" }, SHA, STATUS, TOKEN]],
      ["repo", [{ ...REPO, repo: ".." }, SHA, STATUS, TOKEN]],
    ];
    for (const [field, args] of cases) {
      const result = (statusRequest as (...values: readonly unknown[]) => unknown)(...args) as Record<string, unknown>;
      expect(Object.keys(result).filter((key) => result[key] !== undefined), field).toEqual(["problems"]);
      const problems = result["problems"] as readonly { readonly code: string; readonly message: string }[];
      expect(plain(problems), field).toEqual([{ code: "BOX_STATUS_INVALID", message: `${field} is not valid` }]);
      expect(JSON.stringify(problems), field).not.toContain("github_pat_");
    }
  });
});
