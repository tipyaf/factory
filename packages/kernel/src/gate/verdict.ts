import { parse } from "yaml";
import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { GateRecord } from "../state/records.ts";

export interface VerdictEntry {
  readonly id: string;
  readonly verdict: "pass" | "refuse";
  readonly reason?: string;
}

export interface VerdictRead {
  readonly entries?: readonly VerdictEntry[];
  readonly problems: readonly Problem[];
}

function invalid(message: string): Problem {
  return problem("VERDICT_INVALID", message, 1);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Reads the text of `.fx/verdict.yaml`: one entry per item, or the problems. Pure. */
export function readVerdict(text: string, items: readonly string[]): VerdictRead {
  let data: unknown;
  try {
    data = parse(text);
  } catch {
    data = undefined;
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { problems: [invalid("the file is not a YAML mapping")] };
  const map = data as Record<string, unknown>;
  const problems: Problem[] = [];
  if (map["format"] !== 1) problems.push(invalid("`format` must be 1"));
  const list = map["items"];
  if (!Array.isArray(list)) return { problems: [...problems, invalid("`items` must be a list")] };
  const entries: VerdictEntry[] = [];
  for (const raw of list as unknown[]) {
    const entry = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    const id = entry["id"];
    const verdict = entry["verdict"];
    if (typeof id !== "string" || !items.includes(id)) {
      problems.push(invalid(`unknown item ${typeof id === "string" ? `\`${id}\`` : "(no id)"}`));
    } else if (entries.some((item) => item.id === id)) {
      problems.push(invalid(`item \`${id}\` appears more than once`));
    } else if (verdict !== "pass" && verdict !== "refuse") {
      problems.push(invalid(`item \`${id}\`: \`verdict\` must be \`pass\` or \`refuse\``));
    } else if (verdict === "refuse" && !isText(entry["reason"])) {
      problems.push(invalid(`item \`${id}\`: a refusal needs a non-empty \`reason\``));
    } else {
      entries.push(verdict === "refuse" ? { id, verdict, reason: entry["reason"] as string } : { id, verdict });
    }
  }
  for (const item of items) {
    if (!list.some((raw) => typeof raw === "object" && raw !== null && (raw as Record<string, unknown>)["id"] === item)) {
      problems.push(invalid(`missing item \`${item}\``));
    }
  }
  return problems.length > 0 ? { problems } : { entries, problems };
}

function refusedPath(stage: string, target: string): string {
  const [request = "", story] = target.split("/");
  if (story === undefined && stage === "design") return `.factory/requests/${request}/dossier/domain.md`;
  if (story === undefined && stage === "breakdown") return `.factory/requests/${request}/breakdown.md`;
  if (story === undefined && stage === "architecture") return `.factory/requests/${request}/architecture.md`;
  return story === undefined ? `.factory/requests/${request}/request.md` : `.factory/requests/${request}/stories/${story}.md`;
}

/** Adds the verifier's judgement to a gate record; a refused item fails it. Pure. */
export function applyVerdict(record: GateRecord, entries: readonly VerdictEntry[], runId: string): GateRecord & { readonly verifier: NonNullable<GateRecord["verifier"]> } {
  const refused = entries
    .filter((entry) => entry.verdict === "refuse")
    .map((entry) => ({ path: refusedPath(record.stage, record.target), line: 1, code: "VERIFIER_REFUSED", message: `${entry.id}: ${entry.reason ?? ""}` }));
  return {
    ...record,
    result: refused.length > 0 ? "fail" : record.result,
    problems: [...record.problems, ...refused],
    verifier: { run_id: runId, items: entries },
  };
}
