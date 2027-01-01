import { createHash } from "node:crypto";
import { join, posix } from "node:path";
import { withoutSecrets } from "../check/secrets.ts";
import { problem } from "../spec/common.ts";
import type { SpecFs } from "../spec/fs.ts";
import type { Problem } from "../spec/read.ts";

/** Fingerprint of each upstream file, keyed by its repository-relative path. */
export type Fingerprints = Readonly<Record<string, string>>;

export interface UpstreamSource {
  /** Request ID, for example `REQ-003`. */
  readonly request: string;
  /** Story IDs, for example `S-3`: the one story of a story target, every story of a request target. */
  readonly stories: readonly string[];
  readonly dependsOn: readonly string[];
  readonly rules: readonly string[];
  /** Anchors of the target's checklist, `<path>#<target>`. */
  readonly anchors: readonly string[];
  /** Further repository-relative paths, appended as they are. */
  readonly extra?: readonly string[];
}

/** `sha256:<hex>` of the text with `\r\n` replaced by `\n`. */
export function fingerprintText(text: string): string {
  return `sha256:${createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex")}`;
}

/**
 * `fingerprintText` of a text that people write, for a committed record: its secrets are masked first, by the patterns alone, so
 * that it is the same on every computer and every day. A fast hash of a text with a password would let the password be guessed.
 * A change inside what a pattern masks (a whole database URL up to its host, a whole key block) is not seen; `fx check secrets`
 * refuses such a file.
 */
export function specFingerprint(text: string): string {
  return fingerprintText(withoutSecrets(text.replace(/\r\n/g, "\n"), { known: [], allowed: new Set() }));
}

/** The files a gate of this target depends on, repository-relative, each listed once. */
export function upstreamSet(source: UpstreamSource): string[] {
  const folder = `.factory/requests/${source.request}`;
  const paths = [
    `${folder}/request.md`,
    ...source.stories.map((story) => `${folder}/stories/${story}.md`),
    ...source.dependsOn.map((story) => `${folder}/stories/${story}.md`),
    ...source.rules.map((rule) => `.factory/rules/${rule}.md`),
    ...source.anchors.map((anchor) => posix.normalize(anchor.split("#")[0] ?? "")),
    ...(source.extra ?? []),
  ];
  return [...new Set(paths)];
}

/** Fingerprints of the files that exist, keyed by their repository-relative path. */
export async function fingerprintAll(root: string, paths: readonly string[], fs: SpecFs): Promise<Record<string, string>> {
  const fingerprints: Record<string, string> = {};
  for (const path of paths) {
    const text = await fs.readText(join(root, path));
    if (text !== undefined) fingerprints[path] = specFingerprint(text);
  }
  return fingerprints;
}

/** `UPSTREAM_CHANGED` for each recorded file whose fingerprint differs or that no longer exists. */
export function compareUpstream(recorded: Fingerprints, current: Readonly<Record<string, string | undefined>>): Problem[] {
  const problems: Problem[] = [];
  for (const [path, fingerprint] of Object.entries(recorded)) {
    const now = current[path];
    if (now === fingerprint) continue;
    const message = now === undefined ? `${path} was deleted after the gate` : `${path} changed after the gate`;
    problems.push({ ...problem("UPSTREAM_CHANGED", message, 1), path });
  }
  return problems;
}

/** Compares a gate record's fingerprints with the files as they are now. */
export async function checkGateRecord(record: { readonly fingerprints: Fingerprints }, root: string, fs: SpecFs): Promise<Problem[]> {
  return compareUpstream(record.fingerprints, await fingerprintAll(root, Object.keys(record.fingerprints), fs));
}

/** False when any upstream file of the record changed or disappeared. */
export async function isGateValid(record: { readonly fingerprints: Fingerprints }, root: string, fs: SpecFs): Promise<boolean> {
  return (await checkGateRecord(record, root, fs)).length === 0;
}
