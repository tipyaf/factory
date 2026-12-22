import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import type { AgentSetting, AgentSettings } from "../story/config.ts";
import { pickTable, type PriceTable } from "./pricing.ts";

export interface ModelId {
  readonly family: string;
  readonly major: number;
  readonly minor: number;
}

const MODEL_ID = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?$/;
const DATED_VALUE = /^[^@]+@\d{8}$/;
const LATEST_VALUE = /^([a-z]+)@latest$/;

/** The family and version of a model ID; undefined for a dated ID and any other form. */
export function parseModelId(id: string): ModelId | undefined {
  const [, family, major, minor] = MODEL_ID.exec(id) ?? [];
  return family === undefined ? undefined : { family, major: Number(major), minor: Number(minor ?? 0) };
}

/** Above 0 when `a` is the higher version; 0 for equal versions and for an ID with no version on either side. */
export function compareModelVersions(a: string, b: string): number {
  const left = parseModelId(a);
  const right = parseModelId(b);
  if (left === undefined || right === undefined) return 0;
  return left.major - right.major || left.minor - right.minor;
}

/** Of two equal versions, the ID written without a minor is the shorter one, and wins. */
function higher(a: string, b: string): string {
  const order = compareModelVersions(a, b);
  if (order !== 0) return order > 0 ? a : b;
  return a.length <= b.length ? a : b;
}

export type ResolvedModel = { readonly model: string } | { readonly problem: Problem };

/** The exact model ID of a written value; `table` is the one picked for `month`. */
export function resolveModel(agent: string, value: string, table: PriceTable | undefined, month: string): ResolvedModel {
  if (!value.includes("@") || DATED_VALUE.test(value)) return { model: value };
  const invalid = (message: string): ResolvedModel => ({ problem: problem("AGENT_MODEL_INVALID", `agent \`${agent}\`: ${message}`, 1) });
  const family = LATEST_VALUE.exec(value)?.[1];
  if (family === undefined) return invalid(`model \`${value}\` is not \`<family>@latest\` or a dated model ID`);
  if (table === undefined) {
    return { problem: problem("PRICE_TABLE_MISSING", `agent \`${agent}\`: model \`${value}\` needs a pricing table for ${month} or earlier`, 1) };
  }
  const ids = Object.keys(table.models).filter((id) => parseModelId(id)?.family === family);
  if (ids.length === 0) return invalid(`pricing table ${table.month} has no model of family \`${family}\``);
  return { model: ids.reduce(higher) };
}

export type LoadedAgentSettings =
  | { readonly ok: true; readonly settings: Readonly<Record<string, AgentSetting>> }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** Every agent's model resolved with the table of `at`; `invalid` holds the problems of the table files that are not valid. */
export function resolveAgentModels(read: AgentSettings, tables: readonly PriceTable[], invalid: readonly Problem[], at: string): LoadedAgentSettings {
  const month = at.slice(0, 7);
  const table = pickTable(tables, at);
  const settings: Record<string, AgentSetting> = {};
  const problems: Problem[] = [...read.problems];
  const latest = Object.values(read.settings).some((setting) => setting.model?.endsWith("@latest") === true);
  // An invalid table that applies is refused: the pick must never step back to an older one without saying so.
  if (latest) {
    const applying = invalid.filter((item) => (item.path ?? "").slice((item.path ?? "").lastIndexOf("/") + 1, -".yaml".length) <= month);
    problems.push(...applying.map((item) => ({ ...item, message: `${item.path ?? ""}: ${item.message}` })));
  }
  for (const [agent, setting] of Object.entries(read.settings)) {
    if (setting.model === undefined) {
      settings[agent] = setting;
      continue;
    }
    const resolved = resolveModel(agent, setting.model, table, month);
    if ("problem" in resolved) problems.push(resolved.problem);
    else settings[agent] = { ...setting, model: resolved.model };
  }
  return problems.length === 0 ? { ok: true, settings } : { ok: false, problems };
}
