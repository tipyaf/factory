import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot } from "../../support/temp-workspace.ts";

// The macOS-only texts and the darwin block opener are built from pieces, so that this file holds none of them itself:
// the platform list guard reads the raw text of every integration test file, and check-tests reads its code.
const DARWIN_BLOCK = new RegExp(["describe", "\\.runIf\\(process\\.platform === [\"']darwin[\"']\\)"].join(""));
const MACOS_ONLY_TEXTS: readonly string[] = [
  ["/private", "/tmp"].join(""),
  ["getconf DARWIN_USER", "_TEMP_DIR"].join(""),
  ["pinned", "Claude("].join(""),
  ["withStory", "Repo("].join(""),
];
const HOST = "packages/kernel/test/integration/host/";
const MUTATION_DRY_RUN = `${HOST}typescript-7-mutation-dry-run.test.ts`;

/** The text with every darwin block removed, from its opener to the brace that closes its body. */
function outsideDarwinBlocks(text: string): string {
  let rest = text;
  for (let match = DARWIN_BLOCK.exec(rest); match !== null; match = DARWIN_BLOCK.exec(rest)) {
    const open = rest.indexOf("{", match.index + match[0].length);
    if (open === -1) return rest.slice(0, match.index);
    let depth = 0;
    let end = rest.length;
    for (let i = open; i < rest.length; i += 1) {
      if (rest[i] === "{") depth += 1;
      else if (rest[i] === "}") depth -= 1;
      if (depth === 0) {
        end = i + 1;
        break;
      }
    }
    rest = rest.slice(0, match.index) + rest.slice(end);
  }
  return rest;
}

function macosOnlyTexts(text: string): string[] {
  const outside = outsideDarwinBlocks(text);
  return MACOS_ONLY_TEXTS.filter((marker) => outside.includes(marker));
}

async function hostTestFiles(): Promise<string[]> {
  const entries = await readdir(join(repoRoot, HOST), { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.ts"))
    .map((entry) => `${HOST}${entry.name}`)
    .sort();
}

interface Step {
  readonly run?: string;
}

interface Workflow {
  readonly jobs: Readonly<Record<string, { readonly steps: readonly Step[] }>>;
}

async function ciWorkflow(): Promise<Workflow> {
  return parse(await readFile(join(repoRoot, ".github", "workflows", "ci.yml"), "utf8")) as Workflow;
}

/** The AppArmor profile that box/install.sh writes for bwrap: the body of its heredoc. */
async function boxProfile(): Promise<string> {
  const script = await readFile(join(repoRoot, "box", "install.sh"), "utf8");
  const match = /cat > \/etc\/apparmor\.d\/factory-bwrap <<'(\w+)'\n([\s\S]*?)\n\1\n/.exec(script);
  if (match?.[2] === undefined) throw new Error("box/install.sh writes no AppArmor profile for bwrap");
  return match[2];
}

describe("REQ-045/S-5 the sandbox files run in both jobs", () => {
  it("REQ-045/S-5/AC-1 the guard exits 0, the only host entry of the list is the mutation dry run and the macOS config includes host/*.test.ts", async () => {
    const guard = spawnSync(process.execPath, ["scripts/check-platform-tests.ts"], { cwd: repoRoot, encoding: "utf8" });
    expect(guard.stderr).toBe("");
    expect(guard.status).toBe(0);

    const list = (await readFile(join(repoRoot, "scripts", "macos-integration-tests.txt"), "utf8")).split("\n").map((line) => line.trim());
    expect(list.filter((line) => line.startsWith(HOST))).toEqual([MUTATION_DRY_RUN]);

    const config = await readFile(join(repoRoot, "vitest.integration.macos.config.ts"), "utf8");
    expect(config).toContain("packages/kernel/test/integration/host/*.test.ts");
  });

  it("REQ-045/S-5/AC-1 no host/*.test.ts file holds a macOS-only text outside a darwin block, and one in a linux block or after a darwin block is found", async () => {
    // Canary of the check: only the body of a darwin block is left out.
    const [tmp = "", , claude = "", story = ""] = MACOS_ONLY_TEXTS;
    const opener = ["describe", '.runIf(process.platform === "darwin")'].join("");
    const linux = ["describe", '.runIf(process.platform === "linux")'].join("");
    const inside = `${opener}("mac", () => {\n  it("a", () => { ${claude}); });\n});\n`;
    expect(macosOnlyTexts(inside)).toEqual([]);
    expect(macosOnlyTexts(`${inside}const root = "${tmp}";\n`)).toEqual([tmp]);
    expect(macosOnlyTexts(`${inside}${linux}("linux", () => {\n  ${story}{});\n});\n`)).toEqual([story]);

    const found: string[] = [];
    for (const file of await hostTestFiles()) {
      const text = await readFile(join(repoRoot, file), "utf8");
      for (const marker of macosOnlyTexts(text)) found.push(`${file}: ${marker}`);
    }
    expect(found).toEqual([]);
  });
});

describe("REQ-045/S-5 CI's Linux job installs the sandbox", () => {
  it("REQ-045/S-5/AC-2 a step before the Linux integration tests installs bubblewrap and socat and loads the box's AppArmor profile for bwrap", async () => {
    const steps = (await ciWorkflow()).jobs["integration"]?.steps ?? [];
    const testIndex = steps.findIndex((step) => step.run?.includes("vitest run -c vitest.integration.linux.config.ts") === true);
    expect(testIndex).toBeGreaterThan(0);
    const installIndex = steps.findIndex((step) => (step.run ?? "").includes("apt-get install -y --no-install-recommends bubblewrap socat"));
    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(installIndex).toBeLessThan(testIndex);
    const install = steps[installIndex]?.run ?? "";
    expect(install).toContain("apparmor_parser -r");
    expect(install).toContain(await boxProfile());
  });

  it("REQ-045/S-5/AC-2 user namespaces are granted to /usr/bin/bwrap alone: no step of ci.yml lifts the restriction for every program", async () => {
    const jobs = (await ciWorkflow()).jobs;
    const install = (jobs["integration"]?.steps ?? []).find((step) => (step.run ?? "").includes("apparmor_parser -r"))?.run ?? "";
    expect(install).toContain("/usr/bin/bwrap");
    const steps = Object.values(jobs).flatMap((job) => job.steps);
    expect(steps.filter((step) => JSON.stringify(step).includes("apparmor_restrict_unprivileged_userns"))).toEqual([]);
  });
});
