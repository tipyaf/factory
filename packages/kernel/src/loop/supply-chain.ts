import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { AUDIT_ALLOW_FILE, auditProblems, type AuditResult } from "../check/audit.ts";
import { hookProblems, installSettingProblems, npmrcProblems, otherManifestProblems, supplyKind, usesProblems, versionProblems, type SupplyFile, type SupplyKind } from "../check/supply-chain.ts";
import { git } from "../git/git.ts";
import type { Problem } from "../spec/read.ts";
import { keepGroup } from "../engine/running.ts";

const AUDIT_TIMEOUT_MS = 120_000;

export type SupplyChainOutcome =
  | { readonly ok: true; readonly problems: readonly Problem[]; readonly files: number }
  | { readonly ok: false; readonly message: string };

async function optionalText(path: string): Promise<string | undefined> {
  return readFile(path, "utf8").catch((error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    // A folder here is a submodule: it has no text.
    if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return undefined;
    throw error;
  });
}

/** Runs the supply-chain checks on the tracked files of `root`. */
export async function checkSupplyChain(root: string): Promise<SupplyChainOutcome> {
  const listed = await git(["ls-files", "--deduplicate", "-z"], root);
  if (listed.code !== 0) return { ok: false, message: `git ls-files ended with code ${String(listed.code)}` };
  return { ok: true, ...(await supplyChainOf(listed.stdout.split("\0"), (path) => optionalText(join(root, path)))) };
}

/** The supply-chain checks on the files at `paths`, each read with `textOf`; `undefined` is a file that cannot be read. */
export async function supplyChainOf(
  paths: readonly string[],
  textOf: (path: string) => Promise<string | undefined>,
): Promise<{ problems: Problem[]; files: number }> {
  const found: Record<SupplyKind, SupplyFile[]> = { manifest: [], otherManifest: [], uses: [], workspace: [], npmrc: [], hook: [] };
  for (const path of paths) {
    const kind = supplyKind(path);
    if (kind === undefined) continue;
    // Refused without being read: it may be a dangling link or deleted. A hook that cannot be read is no known one.
    const unread = kind === "npmrc" || kind === "otherManifest";
    const text = unread ? "" : ((await textOf(path)) ?? (kind === "hook" ? "" : undefined));
    if (text !== undefined) found[kind].push({ path, text });
  }
  const problems = [
    ...versionProblems(found.manifest),
    ...usesProblems(found.uses),
    ...installSettingProblems({
      workspaceText: found.workspace[0]?.text ?? "",
      manifestText: found.manifest.find((file) => file.path === "package.json")?.text ?? "",
    }),
    ...npmrcProblems(found.npmrc.map((file) => file.path)),
    ...otherManifestProblems(found.otherManifest.map((file) => file.path)),
    ...hookProblems(found.hook),
  ];
  return { problems, files: Object.values(found).reduce((total, files) => total + files.length, 0) };
}

/** The standard output of `pnpm audit`, or `undefined` when pnpm is missing, too slow or failed. */
function auditReport(root: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const child = spawn("pnpm", ["audit", "--json", "--audit-level", "low"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], detached: true });
    keepGroup(child);
    const chunks: Buffer[] = [];
    const finish = (report: string | undefined): void => {
      clearTimeout(timer);
      child.stdout.destroy();
      resolve(report);
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group has exited since the timer fired.
      }
      finish(undefined);
    }, AUDIT_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => {
      finish(undefined);
    });
    child.on("close", (code) => {
      finish(code === 0 || code === 1 ? Buffer.concat(chunks).toString("utf8") : undefined);
    });
  });
}

/** Audits the dependencies of the project at `root` against its allow file. */
export async function checkAudit(root: string): Promise<AuditResult> {
  const allowText = await optionalText(join(root, AUDIT_ALLOW_FILE));
  const report = await auditReport(root);
  return auditProblems({ report, allowText, today: new Date().toISOString().slice(0, 10) });
}
