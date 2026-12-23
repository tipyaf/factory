import { BlockList, isIPv4, isIPv6 } from "node:net";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { folderVerdict, type FolderEntry } from "./schedule-lease.ts";

export interface EgressPair {
  readonly host: string;
  readonly port: number;
}

export type EgressReason = "method" | "ip_literal" | "malformed" | "host" | "address" | "resolve" | "connect" | "limit";

export type ConnectVerdict =
  | { readonly ok: true; readonly host: string; readonly port: number }
  | { readonly ok: false; readonly reason: EgressReason; readonly host: string | null; readonly port: number | null };

const TARGET = /^((?:[a-z0-9-]+\.)+[a-z0-9-]+):([1-9]\d{0,4})$/;
const IP_TARGET = /^(\[[0-9a-fA-F:.]*\]|(\d+\.){3}\d+):\d+$/;
const MAX_HOST = 253;
const MAX_PORT = 65_535;
const MAX_LINES = 10_000;
const KEPT_MS = 30 * 86_400_000;
const LOG_NAME = /^fx-[0-9a-f]{12}-(\d{4})(\d\d)(\d\d)t(\d\d)(\d\d)(\d\d)(\d{3})z-[0-9a-f]{8}\.jsonl$/;
const OTHERS_WRITE = 0o002;

/** The pair of a text `<host>:<port>` in its one accepted form, or null. Pure. */
export function egressPair(text: string): EgressPair | null {
  const found = TARGET.exec(text);
  if (found === null) return null;
  const host = found[1] ?? "";
  const port = Number(found[2]);
  const numericEnd = /^\d+$/.test(host.slice(host.lastIndexOf(".") + 1));
  return host.length > MAX_HOST || numericEnd || port > MAX_PORT ? null : { host, port };
}

/** Whether the proxy accepts a request, or its first reason to refuse it. Pure. */
export function judgeConnect({ method, target }: { readonly method: string; readonly target: string }, allow: readonly EgressPair[]): ConnectVerdict {
  const pair = egressPair(target);
  const refused = (reason: EgressReason): ConnectVerdict => ({ ok: false, reason, host: pair?.host ?? null, port: pair?.port ?? null });
  if (method !== "CONNECT") return refused("method");
  if (IP_TARGET.test(target)) return refused("ip_literal");
  if (pair === null) return refused("malformed");
  if (!allow.some((item) => item.host === pair.host && item.port === pair.port)) return refused("host");
  return { ok: true, ...pair };
}

function subnets(type: "ipv4" | "ipv6", ranges: readonly (readonly [string, number])[]): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of ranges) list.addSubnet(network, prefix, type);
  return list;
}

const SPECIAL_IPV4 = subnets("ipv4", [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]);
const GLOBAL_IPV6 = subnets("ipv6", [["2000::", 3]]);
// Teredo, 6to4 and documentation
const SPECIAL_IPV6 = subnets("ipv6", [["2001::", 32], ["2002::", 16], ["2001:db8::", 32], ["3fff::", 20]]);

/** True for an address of the public internet. Pure. */
export function publicAddress(address: string): boolean {
  if (isIPv4(address)) return !SPECIAL_IPV4.check(address, "ipv4");
  if (!isIPv6(address) || address.includes("%")) return false;
  return GLOBAL_IPV6.check(address, "ipv6") && !SPECIAL_IPV6.check(address, "ipv6");
}

export interface EgressRequest {
  readonly at: string;
  readonly run: string;
  readonly host: string | null;
  readonly port: number | null;
  readonly reason: EgressReason | null;
  /** The lines already written for the run. */
  readonly lines: number;
}

/** Whether a request may go on, and the line of the log it gives. Pure. */
export function egressLine({ at, run, host, port, reason, lines }: EgressRequest, mask: (text: string) => string): { allowed: boolean; line: string | null } {
  if (lines > MAX_LINES) return { allowed: false, line: null };
  const given = lines === MAX_LINES ? "limit" : reason;
  const allowed = given === null;
  return { allowed, line: JSON.stringify({ at, run, host: host === null ? null : mask(host), port, allowed, reason: given }) };
}

/** The logs of runs started more than 30 days before `now`. Pure. */
export function oldEgressLogs(names: readonly string[], now: string): string[] {
  const at = Date.parse(now);
  return names.filter((name) => {
    const found = LOG_NAME.exec(name);
    if (found === null) return false;
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0, ms = 0] = found.slice(1).map(Number);
    return at - Date.UTC(year, month - 1, day, hour, minute, second, ms) > KEPT_MS;
  });
}

/** Why `.fx` or `.fx/egress` cannot hold the log, under the rules of `.fx/live`; null when it can. Pure. */
export function egressFolderProblem(folder: ".fx" | ".fx/egress", entry: FolderEntry, uid: number): Problem | null {
  const verdict = folderVerdict(entry, uid);
  // a umask of 002 leaves `.fx` group-writable
  if (verdict === "ok" || (folder === ".fx" && verdict === "writable" && (entry.mode & OTHERS_WRITE) === 0)) return null;
  return problem("CONTAINER_PROXY", `${folder} is not safe for the log of the proxy (${verdict})`, 1);
}
