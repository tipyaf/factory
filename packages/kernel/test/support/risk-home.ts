import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * REQ-051/S-4: the box guard refuses project code on a computer that never accepted the risk, and prints a note on stderr
 * each time `FX_BOX_RISK_FILE` is honoured. A test that compares the stderr or the whole output of an `fx` child exactly
 * gives it this environment instead: a temporary HOME with a valid default record, and `FX_BOX_RISK_FILE` pointing outside the temporary root, which the guard ignores.
 */
export async function makeRiskHome(): Promise<string> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "fx-risk-home-")));
  const folder = join(home, ".config", "factory-box");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const record = join(folder, "risk-accepted.json");
  await writeFile(record, `${JSON.stringify({ format: 1, accepted_at: new Date().toISOString() })}\n`, { mode: 0o600 });
  await chmod(record, 0o600);
  // Reachable but not listable: a kernel started inside a sandbox (the request check) lists HOME and refuses to run commands when it can.
  await chmod(home, 0o100);
  return home;
}

/** A file whose parent folder is outside the temporary root: the guard ignores the variable then, reads the default record and prints no note. */
const IGNORED_RISK_FILE = "/risk-accepted.json";

/** The variables that give a child the record of `home`. */
export function riskEnv(home: string): Readonly<Record<string, string>> {
  return { HOME: home, FX_BOX_RISK_FILE: IGNORED_RISK_FILE };
}

export async function removeRiskHome(home: string): Promise<void> {
  await chmod(home, 0o700);
  await rm(home, { recursive: true, force: true });
}
