import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./temp-workspace.ts";

const MANIFEST = join(repoRoot, "packages", "kernel", "package.json");

/** The version of Claude Code that the kernel is pinned to (`fx.claudeCodeVersion`): what a fake engine must answer to be accepted. */
export const PINNED_CLAUDE_VERSION = (JSON.parse(readFileSync(MANIFEST, "utf8")) as { fx: { claudeCodeVersion: string } }).fx.claudeCodeVersion;
