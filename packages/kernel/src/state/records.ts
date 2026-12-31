import type { CheckReuse } from "../story/check-identity.ts";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { gated, writing } from "../engine/running.ts";
import type { Stage } from "../gate/required-items.ts";
import { isRecordText } from "../story/record-lines.ts";
import { appendLine } from "./torn.ts";

export const GATES_FILE = ".factory/state/gates.jsonl";
export const OVERRIDES_FILE = ".factory/state/overrides.jsonl";
export const CORRECTIONS_FILE = ".factory/state/corrections.jsonl";

export interface RecordedProblem {
  readonly path: string;
  readonly line: number;
  readonly code: string;
  readonly message: string;
}

/** One line of `gates.jsonl` (docs/bootstrap/02-spec-format.md, state records). */
export interface GateRecord {
  readonly at: string;
  readonly level: string;
  readonly stage: Stage;
  readonly target: string;
  readonly result: "pass" | "fail";
  readonly problems: readonly RecordedProblem[];
  /** Present only when not empty; never changes `result`. */
  readonly warnings?: readonly RecordedProblem[];
  readonly fingerprints: Readonly<Record<string, string>>;
  readonly overridden: boolean;
  /** In a `build` record of a landing: whether the results of the last checks of the process (green step, fix round or adoption) were used. Nothing decides on it. */
  readonly reuse?: CheckReuse;
  /** The verifier's judgement of the semantic items (gate layer 3), when it ran. */
  readonly verifier?: { readonly run_id: string; readonly key?: string; readonly reused_from?: string; readonly items: readonly { readonly id: string; readonly verdict: "pass" | "refuse"; readonly reason?: string }[] };
}

/** The cause of an override: the verifier's diagnosis causes plus `kernel`. */
export type OverrideCause = "code" | "test" | "spec" | "environment" | "kernel";

/** Who drove the command that wrote a record, as the driver declared it (`FX_ACTOR`, REQ-025/S-4). */
export type Actor = "user" | "orchestrator";

/** One line of `overrides.jsonl`. */
export interface OverrideRecord {
  readonly at: string;
  readonly level: string;
  readonly stage: Stage;
  readonly target: string;
  readonly by: string;
  readonly reason: string;
  readonly previous_result: "pass" | "fail";
  /** Why the override was needed (REQ-016/S-4); absent on older records. */
  readonly cause?: OverrideCause;
  /** The declared driver (REQ-025/S-4); absent on older records. */
  readonly actor?: Actor;
  /** The problems of the defect a restart ends (REQ-078/S-1). */
  readonly problems?: readonly RecordedProblem[];
}

/** One line of `corrections.jsonl`: a human changed the work of a landed story (REQ-020/S-6). */
export interface CorrectionRecord {
  readonly at: string;
  readonly level: string;
  readonly target: string;
  readonly by: string;
  readonly reason: string;
  readonly cause: OverrideCause;
  readonly commit?: string;
  /** The id of the entry this correction closes (REQ-072/S-2). */
  readonly closes?: string;
  readonly actor?: Actor;
}

/**
 * Parses JSON Lines; blank lines are skipped, a malformed line throws with its number.
 * A torn last line is left out, unless `strict` (a text under check).
 */
export function parseJsonLines<T>(text: string, { strict = false }: { readonly strict?: boolean } = {}): T[] {
  const records: T[] = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    if (!strict && index === lines.length - 1 && !isRecordText(line)) return;
    try {
      records.push(JSON.parse(line) as T);
    } catch {
      throw new Error(`invalid JSON on line ${String(index + 1)}`);
    }
  });
  return records;
}

/** Appends one record as a line; records are never rewritten, only a torn last line is set aside. */
export async function appendRecord(path: string, record: unknown): Promise<void> {
  await gated(() => mkdir(dirname(path), { recursive: true }));
  await gated(() => writing(appendLine(path, JSON.stringify(record) + "\n")));
}
