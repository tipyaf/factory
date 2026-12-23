import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

export const AUDIT_ALLOW_FILE = ".factory/security/audit-allow.yaml";

export interface AuditResult {
  readonly problems: Problem[];
  /** The advisory ids an allow entry let through. */
  readonly excepted: string[];
}

const ADVISORY_ID = /^GHSA(?:-[0-9a-z]{4}){3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BELOW_HIGH = ["info", "low", "moderate"];
const COUNTED = ["high", "critical"];
const MINIMUM_REASON = 10;
const MAXIMUM_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

type Values = Readonly<Record<string, unknown>>;

function asObject(value: unknown): Values | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Values) : undefined;
}

function onlyKeys(value: Values, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function dayOf(date: unknown): number | undefined {
  if (typeof date !== "string" || !DATE.test(date)) return undefined;
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) return undefined;
  return time / DAY_MS;
}

/** The advisory ids of the entries that hold `today`, or `undefined` when the file has a fault. */
function liveEntries(text: string, today: string): Set<string> | undefined {
  let value: unknown;
  try {
    value = parse(text);
  } catch {
    return undefined;
  }
  const file = asObject(value);
  const entries = file?.["allow"];
  const now = dayOf(today);
  if (file === undefined || file["format"] !== 1 || !Array.isArray(entries) || !onlyKeys(file, ["format", "allow"]) || now === undefined) return undefined;
  const live = new Set<string>();
  for (const item of entries as unknown[]) {
    const entry = asObject(item);
    if (entry === undefined || !onlyKeys(entry, ["advisory", "reason", "expires"])) return undefined;
    const { advisory, reason, expires } = entry;
    const last = dayOf(expires);
    if (typeof advisory !== "string" || !ADVISORY_ID.test(advisory)) return undefined;
    if (typeof reason !== "string" || reason.trim().length < MINIMUM_REASON) return undefined;
    if (last === undefined || last - now > MAXIMUM_DAYS) return undefined;
    if (last >= now) live.add(advisory);
  }
  return live;
}

function readReport(report: string | undefined): readonly Values[] | undefined {
  if (report === undefined) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(report);
  } catch {
    return undefined;
  }
  const root = asObject(value);
  const advisories = asObject(root?.["advisories"]);
  const counts = asObject(asObject(root?.["metadata"])?.["vulnerabilities"]);
  if (root === undefined || Object.hasOwn(root, "error") || advisories === undefined || counts === undefined) return undefined;
  const listed = Object.values(advisories).map((item) => asObject(item) ?? {});
  const counted = COUNTED.some((severity) => (counts[severity] ?? 0) !== 0);
  const named = listed.some((item) => COUNTED.includes(String(item["severity"])));
  return counted && !named ? undefined : listed;
}

/** A report's text on one line, so that it cannot forge a line of the output. */
function plain(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\p{Cc}\s]+/gu, " ") : "unknown";
}

/** The high and critical advisories of a `pnpm audit --json` report that no live allow entry names. */
export function auditProblems(input: { readonly report: string | undefined; readonly allowText: string | undefined; readonly today: string }): AuditResult {
  const problems: Problem[] = [];
  const excepted = new Set<string>();
  const live = input.allowText === undefined ? new Set<string>() : liveEntries(input.allowText, input.today);
  if (live === undefined) {
    const message = `the file must be \`format: 1\` and a list \`allow\` of advisory, reason of ${String(MINIMUM_REASON)} characters or more, and expires at most ${String(MAXIMUM_DAYS)} days ahead`;
    problems.push({ ...problem("AUDIT_ALLOW_INVALID", message, 1), path: AUDIT_ALLOW_FILE });
  }
  const advisories = readReport(input.report);
  if (advisories === undefined) problems.push(problem("AUDIT_UNREADABLE", "pnpm audit gave no report that can be read", 1));
  for (const advisory of advisories ?? []) {
    const severity = advisory["severity"];
    if (typeof severity === "string" && BELOW_HIGH.includes(severity)) continue;
    const id = advisory["github_advisory_id"];
    if (typeof id === "string" && live?.has(id) === true) excepted.add(id);
    else problems.push(problem("AUDIT_ADVISORY", `${plain(id)} ${plain(severity)} ${plain(advisory["module_name"])}: ${plain(advisory["title"])}`, 1));
  }
  return { problems, excepted: [...excepted] };
}
