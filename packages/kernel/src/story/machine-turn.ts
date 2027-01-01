/**
 * The decisions of the turn of the machine (REQ-086/S-1): who never waits, what a holder says of itself, and what a
 * command that waits prints. Pure.
 */

/** What the kernel and the preflight add to the environment of the commands they run: these never wait for the turn. */
export const MACHINE_MARK = { FX_MACHINE: "skip" } as const;

/** Whether a command with this environment goes on without the turn: a command of a check or of an agent run. */
export function skipsTurn(env: Readonly<Record<string, string | undefined>>): boolean {
  return env["FX_MACHINE"] === MACHINE_MARK.FX_MACHINE || env["FX_AGENT_RUN"] !== undefined;
}

/** What the holder of the turn writes beside its lock. */
export interface TurnHolder {
  readonly pid: number;
  readonly command: string;
  readonly checkout: string;
  readonly time: string;
}

/** The holder that `text` records; undefined when it is absent or does not fit the form. */
export function readHolder(text: string | undefined): TurnHolder | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text ?? "");
  } catch {
    return undefined;
  }
  if (typeof data !== "object" || data === null) return undefined;
  const { pid, command, checkout, time } = data as Readonly<Record<string, unknown>>;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof command !== "string" || typeof checkout !== "string" || typeof time !== "string") return undefined;
  return { pid, command, checkout, time };
}

/** What every line of a wait starts with. */
export const WAITING = "waiting for the machine turn: ";

export function waitingMessage(holder: TurnHolder | undefined): string {
  const who = holder === undefined ? "unknown holder" : `${holder.command} of ${holder.checkout}, pid ${String(holder.pid)}, since ${holder.time}`;
  return `${WAITING}${who}`;
}

/** What a command says when it cannot take the turn in `folder`, and what the user can do. */
export function turnFailure(folder: string, cause: string): string {
  return `the turn of the machine cannot be taken in ${folder}: ${cause}. Correct this folder, or set FX_MACHINE=skip to go on without the turn while no other wide check runs`;
}
