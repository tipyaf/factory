import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const REACH_USAGE = "usage: fx box reach list | add <ip:port> | remove <ip:port> [--json]\n";

const OCTET = /^(0|[1-9][0-9]{0,2})$/;
const PORT = /^[1-9][0-9]{0,4}$/;

function invalid(pair: string): Problem {
  return problem("BOX_REACH_INVALID", `${JSON.stringify(pair)} is not an exact <a>.<b>.<c>.<d>:<port> with a public or private IPv4 address`, 1);
}

/** The problem of a reach pair: only an exact IPv4 address and port outside the reserved ranges passes. Pure. */
export function reachProblem(pair: string): Problem | null {
  const parts = pair.split(":");
  const [address, port] = parts;
  if (parts.length !== 2 || address === undefined || port === undefined) return invalid(pair);
  const octets = address.split(".");
  if (octets.length !== 4 || !octets.every((octet) => OCTET.test(octet))) return invalid(pair);
  const [first = 0, second = 0] = octets.map(Number);
  if (octets.some((octet) => Number(octet) > 255)) return invalid(pair);
  if (!PORT.test(port) || Number(port) > 65535) return invalid(pair);
  if (first === 0 || first === 127 || first >= 224 || (first === 169 && second === 254)) return invalid(pair);
  return null;
}

export type ReachArgs = { readonly verb: "list" } | { readonly verb: "add" | "remove"; readonly pair: string } | { readonly problem: Problem };

/** The verb of `fx box reach` from the arguments after `reach` (`--json` already taken out). Pure. */
export function parseReachArgs(args: readonly string[]): ReachArgs {
  const [verb, ...rest] = args;
  if (verb === "list" && rest.length === 0) return { verb };
  const [pair] = rest;
  if ((verb === "add" || verb === "remove") && rest.length === 1 && pair !== undefined) return { verb, pair };
  return { problem: problem("BOX_REACH_USAGE", REACH_USAGE.trim(), 1) };
}

/** The text of a line before `#`, trimmed. Pure. */
export function pairOf(line: string): string {
  const at = line.indexOf("#");
  return (at < 0 ? line : line.slice(0, at)).trim();
}

export interface ReachChange {
  readonly text: string;
  readonly changed: boolean;
  readonly problem: Problem | null;
}

/** The new text of the reach file after `add` or `remove` of `pair`; every other line is kept byte for byte. Pure. */
export function applyReach(text: string, verb: "add" | "remove", pair: string): ReachChange {
  const lines = text.split(/(?<=\n)/).filter((line) => line !== "");
  const present = lines.some((line) => pairOf(line) === pair);
  if (verb === "add") {
    if (present) return { text, changed: false, problem: null };
    const separator = text === "" || text.endsWith("\n") ? "" : "\n";
    return { text: `${text}${separator}${pair}\n`, changed: true, problem: null };
  }
  if (!present) return { text, changed: false, problem: problem("BOX_REACH_ABSENT", `${pair} is not in the reach list`, 1) };
  return { text: lines.filter((line) => pairOf(line) !== pair).join(""), changed: true, problem: null };
}
