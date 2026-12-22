import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { riskFileChoice, riskRecordProblem, runsProjectCode, type RiskRecordFacts } from "../check/box-guard.ts";
import type { GuardProblem } from "../story/schedule-guard.ts";

export const RISK_NOTE = "note: box guard record from FX_BOX_RISK_FILE";

export interface BoxGuardDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly tempRoot: string;
  readonly uid: number;
  inBox(): Promise<boolean>;
  openRecord(path: string): Promise<RiskRecordFacts | undefined>;
  realpath(path: string): Promise<string>;
  stderr(line: string): void;
}

export function riskRecordPath(home: string): string {
  return join(home, ".config", "factory-box", "risk-accepted.json");
}

/** The record opened once without following a link, and read through that handle; any error is undefined. */
export async function openRecord(path: string): Promise<RiskRecordFacts | undefined> {
  let handle;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stats = await handle.stat();
    if (!stats.isFile()) return { kind: "other", uid: stats.uid, mode: stats.mode, text: "" };
    return { kind: "file", uid: stats.uid, mode: stats.mode, text: await handle.readFile("utf8") };
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

async function attempt(read: () => Promise<string>): Promise<string | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/** The problems that stop the command: project code outside a box, with no valid record of the accepted risk. */
export async function boxGuard(name: string, args: readonly string[], deps: BoxGuardDeps): Promise<GuardProblem[]> {
  if (!runsProjectCode(name, args)) return [];
  if (await deps.inBox()) return [];
  const envFile = deps.env["FX_BOX_RISK_FILE"];
  const choice = riskFileChoice({
    envFile,
    realParent: envFile === undefined || envFile === "" ? undefined : await attempt(() => deps.realpath(dirname(envFile))),
    realTempRoot: await attempt(() => deps.realpath(deps.tempRoot)),
  });
  if (choice.note) deps.stderr(`${RISK_NOTE}\n`);
  const file = choice.file ?? riskRecordPath(deps.home);
  const facts = await deps.openRecord(file);
  if (facts !== undefined && riskRecordProblem({ ...facts, currentUid: deps.uid }) === undefined) return [];
  return [
    {
      path: file,
      line: 1,
      code: "BOX_RISK_NOT_ACCEPTED",
      message: "this computer is not a factory box: run the command in the box, or accept the risk once in a terminal with fx box accept-risk",
    },
  ];
}

/** Whether the record path may be replaced: it is missing or a regular file. */
export async function riskRecordReplaceable(path: string): Promise<boolean> {
  const stats = await lstat(path).catch(() => undefined);
  return stats === undefined || stats.isFile();
}
