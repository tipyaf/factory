export interface PinProblem {
  readonly code: "PIN_MISSING" | "PIN_DISAGREE" | "PIN_NOT_EXACT" | "PIN_NOT_V7" | "LOCK_STALE" | "MANIFEST_INVALID" | "ENGINE_PIN_MISSING" | "TOOLCHAIN_PIN_MISMATCH";
  readonly message: string;
  readonly file?: string;
}

export interface PinManifest {
  readonly file: string;
  readonly importer: string;
  /** The text of the manifest file; the check parses it, so a text that is not JSON is a problem, not a throw. */
  readonly text: string;
}

export interface PinReport {
  readonly pin: string | undefined;
  readonly problems: readonly PinProblem[];
}

const LOCKFILE = "pnpm-lock.yaml";
const ROOT_FILE = "package.json";
const ROOT_IMPORTER = ".";
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TARGET_MAJOR = "7";

interface PinEntry {
  readonly file: string;
  readonly importer: string;
  readonly value: string;
}

interface LockEntry {
  readonly importer: string;
  readonly specifier?: string;
  readonly version?: string;
}

function typescriptEntries(manifest: PinManifest, json: unknown): readonly PinEntry[] {
  if (typeof json !== "object" || json === null) return [];
  const entries: PinEntry[] = [];
  for (const field of ["dependencies", "devDependencies"]) {
    const group: unknown = (json as Record<string, unknown>)[field];
    if (typeof group !== "object" || group === null) continue;
    const value: unknown = (group as Record<string, unknown>)["typescript"];
    if (typeof value === "string") entries.push({ file: manifest.file, importer: manifest.importer, value });
  }
  return entries;
}

function unquote(text: string): string {
  return text.replace(/^(['"])(.*)\1$/, "$2");
}

/** The `typescript` entries of the importers of a pnpm lockfile, one per dependency group. */
function lockImporters(lock: string): { readonly importers: readonly string[]; readonly entries: readonly LockEntry[] } {
  const importers: string[] = [];
  const entries: LockEntry[] = [];
  let inImporters = false;
  let importer: string | undefined;
  let current: { importer: string; specifier?: string; version?: string } | undefined;
  const flush = (): void => {
    if (current !== undefined) entries.push(current);
    current = undefined;
  };
  for (const line of lock.split("\n")) {
    if (/^\S/.test(line)) {
      flush();
      inImporters = line.trim() === "importers:";
      importer = undefined;
      continue;
    }
    if (!inImporters) continue;
    const key = /^ {2}(\S.*):$/.exec(line);
    if (key?.[1] !== undefined) {
      flush();
      importer = unquote(key[1]);
      importers.push(importer);
      continue;
    }
    if (importer === undefined) continue;
    if (/^ {6}\S/.test(line)) {
      flush();
      if (line.trim() === "typescript:") current = { importer };
      continue;
    }
    const field = /^ {8}(specifier|version): (.*)$/.exec(line);
    if (current !== undefined && field?.[1] !== undefined && field[2] !== undefined) {
      if (field[1] === "specifier") current.specifier = unquote(field[2].trim());
      else current.version = unquote(field[2].trim());
    }
  }
  flush();
  return { importers, entries };
}

function lockProblems(pin: string, manifestEntries: readonly PinEntry[], lock: string): readonly PinProblem[] {
  const problems: PinProblem[] = [];
  const hasPackage = lock.split("\n").some((line) => /^ {2}\S/.test(line) && unquote(line.trim().slice(0, -1)) === `typescript@${pin}` && line.endsWith(":"));
  if (!hasPackage) problems.push({ code: "LOCK_STALE", file: LOCKFILE, message: `the lockfile has no typescript@${pin}: package entry` });
  const { entries } = lockImporters(lock);
  for (const entry of entries) {
    if (entry.specifier !== pin || entry.version !== pin) {
      problems.push({
        code: "LOCK_STALE",
        file: LOCKFILE,
        message: `importer ${entry.importer} has typescript ${entry.specifier ?? "?"} (version ${entry.version ?? "?"}), the pin is ${pin}`,
      });
    }
  }
  const locked = new Set(entries.map((entry) => entry.importer));
  for (const importer of new Set(manifestEntries.map((entry) => entry.importer))) {
    if (!locked.has(importer)) {
      problems.push({ code: "LOCK_STALE", file: LOCKFILE, message: `importer ${importer} pins typescript but has no typescript entry in the lockfile` });
    }
  }
  return problems;
}

/** Computes the problems of the `typescript` pins of the manifests and the lockfile text. Fails closed: no pin, no root manifest and a manifest that is not JSON are problems. Pure. */
export function checkToolchainPins(manifests: readonly PinManifest[], lock: string): PinReport {
  const problems: PinProblem[] = [];
  if (!manifests.some((manifest) => manifest.importer === ROOT_IMPORTER)) {
    problems.push({ code: "PIN_MISSING", file: ROOT_FILE, message: `the root ${ROOT_FILE} is missing` });
  }
  const entries: PinEntry[] = [];
  for (const manifest of manifests) {
    try {
      const json: unknown = JSON.parse(manifest.text);
      entries.push(...typescriptEntries(manifest, json));
    } catch (error) {
      problems.push({ code: "MANIFEST_INVALID", file: manifest.file, message: `${manifest.file} is not valid JSON: ${(error as Error).message}` });
    }
  }
  const first = entries[0];
  if (first === undefined) {
    problems.push({ code: "PIN_MISSING", message: "no manifest has a typescript entry in dependencies or devDependencies" });
    return { pin: undefined, problems };
  }
  const values = [...new Set(entries.map((entry) => entry.value))];
  if (values.length > 1) {
    const detail = entries.map((entry) => `${entry.file} ${entry.value}`).join(", ");
    problems.push({ code: "PIN_DISAGREE", message: `the typescript entries differ: ${detail}` });
  }
  for (const entry of entries) {
    if (!EXACT.test(entry.value)) {
      problems.push({ code: "PIN_NOT_EXACT", file: entry.file, message: `typescript ${entry.value} is not an exact version` });
    } else if (entry.value.split(".")[0] !== TARGET_MAJOR) {
      problems.push({ code: "PIN_NOT_V7", file: entry.file, message: `typescript ${entry.value} is not a ${TARGET_MAJOR}.x version` });
    }
  }
  if (values.length === 1) problems.push(...lockProblems(first.value, entries, lock));
  return { pin: values.length === 1 ? first.value : undefined, problems };
}

const SHA256 = /^[0-9a-f]{64}$/;
const KERNEL_FILE = "packages/kernel/package.json";
const VERSIONS_FILE = "box/versions.env";

/** The hash of `<platform>-<arch>` in the parsed `fx.claudeCodeSha256` map, or the problem when it is absent or not 64 lowercase hex characters. Pure. */
export function claudePin(pins: Readonly<Record<string, unknown>>, platform: string, arch: string): string | PinProblem {
  const key = `${platform}-${arch}`;
  const value = Object.hasOwn(pins, key) ? pins[key] : undefined;
  if (typeof value === "string" && SHA256.test(value)) return value;
  return { code: "ENGINE_PIN_MISSING", file: KERNEL_FILE, message: `fx.claudeCodeSha256 has no 64-hex SHA-256 for ${key}` };
}

/** `export`, `readonly` or `declare` (with flags) before `NAME=value`, which the shell applies as an assignment. */
const DECLARATION_PREFIX = /^(?:export|readonly|declare(?:\s+-[A-Za-z]+)*)\s+/;

function envValue(text: string, name: string): string | undefined {
  let found: string | undefined;
  for (const line of text.split("\n")) {
    const trimmed = line.trim().replace(DECLARATION_PREFIX, "");
    if (trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0 && trimmed.slice(0, eq) === name) found = trimmed.slice(eq + 1);
  }
  return found;
}

const BOX_VARIABLES = [
  { variable: "CLAUDE_CODE_SHA256_ARM64", platform: "linux", arch: "arm64" },
  { variable: "CLAUDE_CODE_SHA256_X64", platform: "linux", arch: "x64" },
] as const;

function kernelMissing(message: string): PinProblem[] {
  return [{ code: "ENGINE_PIN_MISSING", file: KERNEL_FILE, message }];
}

/**
 * Compares the Linux hashes of `fx.claudeCodeSha256` (text of `packages/kernel/package.json`) with those of `box/versions.env`.
 * Each input is a file text or `undefined` when the file is absent; fails closed: a missing or unreadable input is a problem. Pure.
 */
export function checkClaudePins(kernelManifest: string | undefined, versionsEnv: string | undefined): readonly PinProblem[] {
  if (kernelManifest === undefined) return kernelMissing(`${KERNEL_FILE} is missing`);
  let json: unknown;
  try {
    json = JSON.parse(kernelManifest);
  } catch {
    return kernelMissing(`${KERNEL_FILE} is not valid JSON`);
  }
  const fx: unknown = typeof json === "object" && json !== null ? (json as Record<string, unknown>)["fx"] : undefined;
  const pins: unknown = typeof fx === "object" && fx !== null ? (fx as Record<string, unknown>)["claudeCodeSha256"] : undefined;
  if (typeof pins !== "object" || pins === null || Array.isArray(pins)) {
    return kernelMissing("fx.claudeCodeSha256 is not a map of <platform>-<arch> to SHA-256");
  }
  const map = pins as Record<string, unknown>;
  const problems: PinProblem[] = [];
  const hashes = BOX_VARIABLES.map((entry) => ({ ...entry, hash: claudePin(map, entry.platform, entry.arch) }));
  for (const { hash } of hashes) if (typeof hash !== "string") problems.push(hash);
  if (versionsEnv === undefined) {
    problems.push({ code: "TOOLCHAIN_PIN_MISMATCH", file: VERSIONS_FILE, message: `${VERSIONS_FILE} is missing` });
    return problems;
  }
  for (const { variable, platform, arch, hash } of hashes) {
    const value = envValue(versionsEnv, variable);
    if (value === undefined) problems.push({ code: "TOOLCHAIN_PIN_MISMATCH", file: VERSIONS_FILE, message: `${VERSIONS_FILE} has no ${variable}` });
    else if (typeof hash === "string" && value !== hash) {
      problems.push({ code: "TOOLCHAIN_PIN_MISMATCH", file: VERSIONS_FILE, message: `${VERSIONS_FILE} ${variable} differs from fx.claudeCodeSha256["${platform}-${arch}"]` });
    }
  }
  return problems;
}
