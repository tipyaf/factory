export const STATUS_TOKEN_PATH = "/etc/factory-box/secrets/status-token";
export const STATUS_TOKEN_FROM = "/etc";
export const STATUS_TOKEN_GROUP = "factory-ci";
export const STATUS_API = "https://api.github.com";

export interface StatusProblem {
  readonly code: string;
  readonly message: string;
}

export type EntryType = "dir" | "file" | "link" | "other" | "missing";

/** The `lstat` facts of one entry from `from` down to the token file. */
export interface TokenEntry {
  readonly path: string;
  readonly type: EntryType;
  readonly uid: number;
  readonly gid: number;
  readonly mode: number;
  readonly nlink: number;
}

export interface TokenExpected {
  readonly uid: number;
  readonly gid: number;
}

export interface CheckedFile {
  readonly path: string;
  readonly dev: number;
  readonly ino: number;
  readonly type: EntryType;
}

export interface OpenedFile {
  readonly dev: number;
  readonly ino: number;
  readonly type: EntryType;
  readonly nlink: number;
}

function unsafe(message: string): StatusProblem {
  return { code: "BOX_TOKEN_UNSAFE", message };
}

function octal(mode: number): string {
  return (mode & 0o7777).toString(8);
}

/** The first problem of an entry, or `null`. `last` is the file, `lastFolder` the folder holding it. */
function entryProblem(
  entry: TokenEntry,
  position: { readonly last: boolean; readonly lastFolder: boolean },
  expected: TokenExpected,
): StatusProblem | null {
  const { path } = entry;
  if (entry.type === "link") return unsafe(`${path} is a link`);
  if (position.last && entry.type !== "file") return unsafe(`${path} is not a regular file`);
  if (!position.last && entry.type !== "dir") return unsafe(`${path} is not a folder`);
  if (position.last && entry.nlink !== 1) return unsafe(`${path} has ${String(entry.nlink)} links`);
  if (entry.uid !== expected.uid) return unsafe(`${path} is not owned by uid ${String(expected.uid)}`);
  if (!position.last) {
    if ((entry.mode & 0o022) !== 0) return unsafe(`${path} is writable by group or others`);
    if (position.lastFolder && (entry.mode & 0o007) !== 0) return unsafe(`${path} mode ${octal(entry.mode)} lets others in`);
    return null;
  }
  if (entry.gid !== expected.gid) return unsafe(`${path} is not in group ${String(expected.gid)}`);
  if ((entry.mode & 0o7777) !== 0o440) return unsafe(`${path} mode ${octal(entry.mode)} is not 440`);
  return null;
}

/** The problems of the facts of the token file and of every folder above it; at most one per entry. */
export function tokenProblems(facts: readonly TokenEntry[], expected: TokenExpected): readonly StatusProblem[] {
  const missing = facts.find((entry) => entry.type === "missing");
  if (missing !== undefined) {
    return [
      {
        code: "BOX_TOKEN_MISSING",
        message: `${missing.path} does not exist; the user installs the status token (REQ-048 runbook)`,
      },
    ];
  }
  const problems: StatusProblem[] = [];
  facts.forEach((entry, index) => {
    const found = entryProblem(
      entry,
      { last: index === facts.length - 1, lastFolder: index === facts.length - 2 },
      expected,
    );
    if (found !== null) problems.push(found);
  });
  return problems;
}

/** Compares the `lstat` facts of the file with the `fstat` facts of the opened descriptor. */
export function openedProblems(checked: CheckedFile, opened: OpenedFile): readonly StatusProblem[] {
  if (opened.dev !== checked.dev || opened.ino !== checked.ino || opened.type !== "file") {
    return [unsafe(`${checked.path} changed while it was read`)];
  }
  if (opened.nlink !== 1) return [unsafe(`${checked.path} has ${String(opened.nlink)} links`)];
  return [];
}

/** The fields of the line of `/etc/group` whose first field is `name`, or `null`. */
function groupFields(text: string, name: string): readonly string[] | null {
  for (const line of text.split("\n")) {
    const fields = line.split(":");
    if (fields[0] === name) return fields;
  }
  return null;
}

/** A gid field as a number: decimal digits only, so an empty or padded field is read the same everywhere. */
function parseGid(field: string | undefined): number | null {
  return field !== undefined && /^[0-9]{1,10}$/.test(field) ? Number(field) : null;
}

/** The gid (third field) of group `name` in the text of `/etc/group`, or `null`. */
export function groupId(text: string, name: string): number | null {
  const fields = groupFields(text, name);
  return fields === null ? null : parseGid(fields[2]);
}

/**
 * The sorted names holding group `name`: members of every `/etc/group` line giving its gid (whatever the line's
 * name) and users of `/etc/passwd` with that primary gid; `null` when no such group or no readable gid.
 */
export function groupMembers(groupText: string, passwdText: string, name: string): readonly string[] | null {
  const gid = groupId(groupText, name);
  if (gid === null) return null;
  const members = new Set<string>();
  for (const line of groupText.split("\n")) {
    const fields = line.split(":");
    if (parseGid(fields[2]) !== gid) continue;
    for (const member of (fields[3] ?? "").split(",")) if (member !== "") members.add(member);
  }
  for (const line of passwdText.split("\n")) {
    const user = line.split(":");
    if (user[0] !== undefined && user[0] !== "" && parseGid(user[3]) === gid) members.add(user[0]);
  }
  return [...members].sort();
}

/** No problem only for a group holding exactly `ci`. */
export function groupProblems(members: readonly string[] | null): readonly StatusProblem[] {
  if (members !== null && members.length === 1 && members[0] === "ci") return [];
  return [unsafe(`group ${STATUS_TOKEN_GROUP} must exist and hold only ci`)];
}

export interface StatusRepo {
  readonly owner: string;
  readonly repo: string;
}

export interface CommitStatus {
  readonly state: string;
  readonly context: string;
  readonly description: string;
}

export interface StatusRequestInit {
  readonly method: "POST";
  readonly redirect: "error";
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export type StatusRequestResult =
  | { readonly url: string; readonly init: StatusRequestInit; readonly problems?: undefined }
  | { readonly problems: readonly StatusProblem[] };

const OWNER = /^[A-Za-z0-9-]{1,39}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const STATES: readonly string[] = ["error", "failure", "pending", "success"];
const CONTEXT = /^factory-box\/(gate|[a-z0-9][a-z0-9.-]{0,39})$/;
const DESCRIPTION = /^[\x20-\x7e]{1,140}$/;

/** The request posting `status` on commit `sha` of `repo`, or the problems of its invalid fields. */
export function statusRequest(repo: StatusRepo, sha: string, status: CommitStatus, token: string): StatusRequestResult {
  const checks: readonly (readonly [string, boolean])[] = [
    ["owner", OWNER.test(repo.owner)],
    ["repo", REPO.test(repo.repo) && repo.repo !== "." && repo.repo !== ".."],
    ["sha", SHA.test(sha)],
    ["state", STATES.includes(status.state)],
    ["context", CONTEXT.test(status.context)],
    ["description", DESCRIPTION.test(status.description)],
  ];
  const problems = checks
    .filter(([, valid]) => !valid)
    .map(([field]) => ({ code: "BOX_STATUS_INVALID", message: `${field} is not valid` }));
  if (problems.length > 0) return { problems };
  return {
    url: `${STATUS_API}/repos/${repo.owner}/${repo.repo}/statuses/${sha}`,
    init: {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "factory-box-ci",
      },
      body: JSON.stringify({ state: status.state, context: status.context, description: status.description }),
    },
  };
}
