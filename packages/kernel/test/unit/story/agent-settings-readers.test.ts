import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../support/temp-workspace.ts";

const SRC = join(repoRoot, "packages", "kernel", "src");

describe("REQ-052/S-1 one reader of the model settings", () => {
  it("REQ-052/S-1/AC-7 readAgentSettings is named only where it is defined and in the loader", () => {
    const naming = readdirSync(SRC, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => readFileSync(path, "utf8").includes("readAgentSettings"))
      .map((path) => relative(SRC, path).split(sep).join("/"));
    expect(naming.sort()).toEqual(["loop/agent-settings.ts", "story/config.ts"]);
  });

  it("REQ-052/S-1/AC-7 the reference states the latest form and its refusal", () => {
    const text = readFileSync(join(repoRoot, "docs", "kernel", "configuration.md"), "utf8");
    const rows = text.split("\n").filter((line) => line.startsWith("| `agents.<name>.model` |"));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("opus@latest");
    expect(rows[0]).toContain("AGENT_MODEL_INVALID");
  });
});
