/** What the box guard decides (REQ-051/S-4, ADR-0071 decision 4): which command lines run project code, which risk record is read, and when it is valid. Pure. */

/** The commands that run no agent and no project command. Everything else is guarded (fail closed). */
const ALLOWED_COMMANDS: ReadonlySet<string> = new Set(["check", "context", "inbox", "question", "level", "plan", "runs", "status", "box", "clean"]);

const ALLOWED_FIRST: Readonly<Record<string, ReadonlySet<string>>> = {
  gate: new Set(["status", "override"]),
  request: new Set(["new"]),
  story: new Set(["status", "retry", "restart", "correct"]),
  spec: new Set(["check"]),
  design: new Set(["validate"]),
  schedule: new Set(["status", "plan", "hold", "resume", "stop"]),
};

/** True for every command line except the listed ones. */
export function runsProjectCode(name: string, args: readonly string[]): boolean {
  if (ALLOWED_COMMANDS.has(name)) return false;
  const first = args[0];
  return !(first !== undefined && ALLOWED_FIRST[name]?.has(first) === true);
}

function isUnder(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);
}

/**
 * The record to read: `file` is the one `FX_BOX_RISK_FILE` names when the real path of its folder lies under the real temporary root
 * (then `note` is due), else undefined (the default record).
 */
export function riskFileChoice(input: {
  readonly envFile: string | undefined;
  readonly realParent: string | undefined;
  readonly realTempRoot: string | undefined;
}): { readonly file: string | undefined; readonly note: boolean } {
  const { envFile, realParent, realTempRoot } = input;
  if (envFile === undefined || envFile === "" || realParent === undefined || realTempRoot === undefined) return { file: undefined, note: false };
  return isUnder(realParent, realTempRoot) ? { file: envFile, note: true } : { file: undefined, note: false };
}

export interface RiskRecordFacts {
  readonly kind: "file" | "other";
  readonly uid: number;
  readonly mode: number;
  readonly text: string;
}

/** Why the record is not valid, or undefined when it is: a regular file of the current user, no group or other write bit, JSON with `format` 1 and a string `accepted_at`. */
export function riskRecordProblem(facts: RiskRecordFacts & { readonly currentUid: number }): string | undefined {
  if (facts.kind !== "file") return "the record is not a regular file";
  if (facts.uid !== facts.currentUid) return "the record belongs to another user";
  if ((facts.mode & 0o022) !== 0) return "the record can be written by its group or others";
  let parsed: unknown;
  try {
    parsed = JSON.parse(facts.text);
  } catch {
    return "the record is not JSON";
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "the record is not a JSON object";
  const record = parsed as Record<string, unknown>;
  if (record["format"] !== 1) return "the record format is not 1";
  if (typeof record["accepted_at"] !== "string") return "the record has no accepted_at";
  return undefined;
}
