import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const REQ = ".factory/requests/REQ-010";
const STORY = `${REQ}/stories/S-1.md`;
const CHECKLIST = `${REQ}/checklists/acceptance.yaml`;
const GATES = ".factory/state/gates.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const REASON = "the lint rule is wrong for this file";

const ACCEPTANCE_ITEMS = ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"];
const SPECS_ITEMS = ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"];

const STORY_LINES = [
  "---",
  "format: 1",
  "id: S-1",
  "request: REQ-010",
  "title: First",
  "component: kernel",
  "rules: [TST-001]",
  "---",
  "## Behaviour",
  "Does it.",
  "## Acceptance criteria",
  "### AC-1 — Works",
  "Given a",
  "When b",
  "Then c",
  "Level: unit",
];

function acceptance(missing?: [string, string]): string {
  const lines = ["format: 1", "stage: acceptance", "target: REQ-010", "items:"];
  for (const id of ACCEPTANCE_ITEMS) {
    if (missing?.[0] === id) lines.push(`  - id: ${id}`, "    state: missing", `    reason: ${missing[1]}`);
    else lines.push(`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`);
  }
  return lines.join("\n") + "\n";
}

const PROJECT: Readonly<Record<string, string>> = {
  ".factory/project.yaml": "format: 1\nproject:\n  id: demo\n  autonomy_level: L0\ncomponents:\n  kernel:\n    path: packages/kernel\n",
  ".factory/rules/TST-001.md": "---\nformat: 1\nid: TST-001\nkind: mandatory\n---\nTests name their AC.\n",
  [`${REQ}/request.md`]: [
    "---",
    "format: 1",
    "id: REQ-010",
    "type: feature",
    "title: Demo",
    "wave: W0",
    "components: [kernel]",
    "---",
    "## Need",
    "Why.",
    "## Scope",
    "- What.",
    "## Stories",
    "- S-1 — First",
  ].join("\n"),
  [STORY]: STORY_LINES.join("\n"),
  [`${REQ}/checklists/specs-S-1.yaml`]: [
    "format: 1",
    "stage: specs",
    "target: REQ-010/S-1",
    "items:",
    ...SPECS_ITEMS.flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${STORY}#AC-1`]),
  ].join("\n") + "\n",
};

const FILES: Readonly<Record<string, string>> = { ...PROJECT, [CHECKLIST]: acceptance() };

async function withWorkspace<T>(files: Readonly<Record<string, string>>, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-gate-request-"));
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    await run("git", ["init", "-q"], dir);
    await run("git", ["config", "user.name", "Ada"], dir);
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

async function records(dir: string, file: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(dir, file), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("REQ-027/S-2 fx gate takes a request target", () => {
  it("REQ-027/S-2/AC-1 fx gate acceptance runs the gate on a request", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["gate", "acceptance", "REQ-010"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("gate acceptance REQ-010: pass");
      const last = (await records(dir, GATES)).at(-1);
      expect(last).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "pass" });
      expect(last).not.toHaveProperty("verifier");
    });
  });

  it("REQ-027/S-2/AC-1 the JSON output is the record", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["--json", "gate", "acceptance", "REQ-010"], dir);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual((await records(dir, GATES)).at(-1));
    });
  });

  it("REQ-027/S-2/AC-2 a failing item exits 1 and records the failure", async () => {
    await withWorkspace({ ...PROJECT, [CHECKLIST]: acceptance(["coverage-complete", "coverage fails"]) }, async (dir) => {
      const result = await fx(["gate", "acceptance", "REQ-010"], dir);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("ITEM_NOT_COVERED");
      expect(result.stdout).toContain("gate acceptance REQ-010: fail");
      const gates = await records(dir, GATES);
      expect(gates).toHaveLength(1);
      expect(gates[0]).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "fail" });
    });
  });

  it("REQ-027/S-2/AC-2 a missing checklist exits 2 and appends nothing", async () => {
    await withWorkspace(PROJECT, async (dir) => {
      const result = await fx(["gate", "acceptance", "REQ-010"], dir);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain(`checklist not found: ${CHECKLIST}`);
      expect(await records(dir, GATES)).toEqual([]);
    });
  });

  it("REQ-027/S-2/AC-3 a stage and a target of different kinds are refused", async () => {
    await withWorkspace(FILES, async (dir) => {
      const specs = await fx(["gate", "specs", "REQ-010"], dir);
      expect(specs.code).toBe(2);
      expect(specs.stderr).toContain(`checklist not found: ${REQ}/checklists/specs.yaml`);
      expect(specs.stderr).not.toContain("gates a story, not a request");
      const cases: readonly [readonly string[], string][] = [
        [["gate", "build", "REQ-010"], "stage build gates a story, not a request"],
        [["gate", "acceptance", "REQ-010/S-1"], "stage acceptance gates a request, not a story"],
      ];
      for (const [args, message] of cases) {
        const result = await fx(args, dir);
        expect(result.code, args.join(" ")).toBe(2);
        expect(result.stderr, args.join(" ")).toContain(message);
        expect(result.stderr).toContain("fx gate <stage> <REQ-nnn/S-n | REQ-nnn>");
        expect(result.stderr).toContain("fx gate status <REQ-nnn/S-n | REQ-nnn>");
        expect(result.stderr).toContain('fx gate override <stage> <REQ-nnn/S-n | REQ-nnn> --reason "<text>" --cause code|test|spec|environment|kernel');
      }
      expect(await records(dir, GATES)).toEqual([]);
    });
  });

  it("REQ-027/S-2/AC-3 a target that is neither form is refused", async () => {
    await withWorkspace(FILES, async (dir) => {
      for (const args of [["gate", "acceptance", "REQ-10"], ["gate", "status", "REQ-10"], ["gate", "acceptance", "S-1"]]) {
        const result = await fx(args, dir);
        expect(result.code, args.join(" ")).toBe(2);
        expect(result.stderr, args.join(" ")).toContain("fx gate <stage> <REQ-nnn/S-n | REQ-nnn>");
        expect(result.stderr).not.toContain("gates a");
      }
      expect(await records(dir, GATES)).toEqual([]);
    });
  });

  it("REQ-027/S-2/AC-4 status lists the stages of the target and goes stale with the spec", async () => {
    await withWorkspace(FILES, async (dir) => {
      const before = await fx(["gate", "status", "REQ-010"], dir);
      expect(before.code).toBe(0);
      expect(before.stdout.trim()).toBe("design: no valid gate\nbreakdown: no valid gate\narchitecture: no valid gate\nspecs: no valid gate\nacceptance: no valid gate");
      expect((await fx(["gate", "acceptance", "REQ-010"], dir)).code).toBe(0);
      const passed = await fx(["gate", "status", "REQ-010"], dir);
      expect(passed.stdout.trim()).toMatch(/^design: no valid gate\nbreakdown: no valid gate\narchitecture: no valid gate\nspecs: no valid gate\nacceptance: pass \S+$/);
      await writeFile(join(dir, STORY), STORY_LINES.join("\n").replace("Does it.", "Does it differently."));
      const stale = await fx(["gate", "status", "REQ-010"], dir);
      expect(stale.stdout.trim()).toBe("design: no valid gate\nbreakdown: no valid gate\narchitecture: no valid gate\nspecs: no valid gate\nacceptance: no valid gate");
      const story = await fx(["gate", "status", "REQ-010/S-1"], dir);
      expect(story.stdout).toMatch(/^specs:/m);
      expect(story.stdout).toMatch(/^build:/m);
      expect(story.stdout).not.toMatch(/^acceptance:/m);
    });
  });

  it("REQ-027/S-2/AC-4 the JSON status holds the target and its stages", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["--json", "gate", "status", "REQ-010"], dir);
      expect(JSON.parse(result.stdout)).toEqual({ target: "REQ-010", stages: { design: null, breakdown: null, architecture: null, specs: null, acceptance: null } });
    });
  });

  it("REQ-027/S-2/AC-5 a request's acceptance gate can be overridden", async () => {
    await withWorkspace({ ...PROJECT, [CHECKLIST]: acceptance(["coverage-complete", "coverage fails"]) }, async (dir) => {
      expect((await fx(["gate", "acceptance", "REQ-010"], dir)).code).toBe(1);
      const result = await fx(["gate", "override", "acceptance", "REQ-010", "--reason", REASON, "--cause", "spec"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const overrides = await records(dir, OVERRIDES);
      expect(overrides).toHaveLength(1);
      expect(overrides[0]).toMatchObject({ stage: "acceptance", target: "REQ-010", previous_result: "fail" });
      const gates = await records(dir, GATES);
      expect(gates).toHaveLength(2);
      expect(gates[1]).toMatchObject({ stage: "acceptance", target: "REQ-010", result: "pass", overridden: true });
      const status = await fx(["gate", "status", "REQ-010"], dir);
      expect(status.stdout.trim()).toMatch(/^design: no valid gate\nbreakdown: no valid gate\narchitecture: no valid gate\nspecs: no valid gate\nacceptance: pass \S+ \(overridden\)$/);
    });
  });

  it("REQ-027/S-2/AC-5 a request with no acceptance record has nothing to override", async () => {
    await withWorkspace(FILES, async (dir) => {
      const result = await fx(["gate", "override", "acceptance", "REQ-011", "--reason", REASON, "--cause", "spec"], dir);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("OVERRIDE_NOTHING");
      expect(await records(dir, OVERRIDES)).toEqual([]);
      expect(await records(dir, GATES)).toEqual([]);
    });
  });
});

const SIX = ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6"];
const SECURITY_CHECKLIST = "docs/security-checklist.md";
const PLAN = ".factory/plan.yaml";
const CITED = "**Items this request cites**: SEC-001\n";
const NO_PROBE = "No probe: it changes one message.\n";
const W3_NOTES = `${(PROJECT[`${REQ}/request.md`] ?? "").replace("wave: W0", "wave: W3").replace("- S-1 — First", SIX.map((id) => `- ${id} — First`).join("\n"))}\n## Notes\n`;
const W3_REQUEST = `${W3_NOTES}${NO_PROBE}`;

/** A W3 request of six stories that cites no security item, with the plan, the security checklist and every specs checklist. */
const SECURITY_FILES: Readonly<Record<string, string>> = {
  ...PROJECT,
  ".factory/project.yaml": `${PROJECT[".factory/project.yaml"] ?? ""}paths:\n  security_checklist: ${SECURITY_CHECKLIST}\n`,
  [PLAN]: 'format: 1\nlots:\n  - id: "3.0"\n    wave: W3\n    requests: [REQ-010]\n    summary: "Security"\n',
  [SECURITY_CHECKLIST]: "| Id | Requirement |\n|---|---|\n| SEC-001 | No secret |\n| SEC-150 | The gate |\n",
  [`${REQ}/request.md`]: W3_REQUEST,
  ...Object.fromEntries(
    SIX.flatMap((id) => [
      [`${REQ}/stories/${id}.md`, STORY_LINES.join("\n").replace("id: S-1", `id: ${id}`)],
      [`${REQ}/checklists/specs-${id}.yaml`, (PROJECT[`${REQ}/checklists/specs-S-1.yaml`] ?? "").replaceAll("S-1", id)],
    ]),
  ),
  [`${REQ}/checklists/specs.yaml`]: [
    "format: 1",
    "stage: specs",
    "target: REQ-010",
    "items:",
    ...["need-described", "scope-covered", "stories-gated", "rules-listed"].flatMap((id) => [`  - id: ${id}`, "    state: covered", `    anchor: ${REQ}/request.md#stories`]),
    "",
  ].join("\n"),
};

/** Runs the specs gate of the six stories: each passes, whatever the request cites. */
async function gateStories(dir: string): Promise<void> {
  for (const id of SIX) {
    const result = await fx(["gate", "specs", `REQ-010/${id}`], dir);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    expect(result.stdout + result.stderr).not.toMatch(/SECURITY_|PROBE_|warning:/);
  }
}

describe("REQ-057/S-3 the specs gate of a request checks its security items", () => {
  it("REQ-057/S-3/AC-3 a W3 request that cites no item fails, its stories do not", async () => {
    await withWorkspace(SECURITY_FILES, async (dir) => {
      await gateStories(dir);
      const result = await fx(["gate", "specs", "REQ-010"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("SECURITY_ITEM_MISSING");
      const last = (await records(dir, GATES)).at(-1);
      expect(last).toMatchObject({ target: "REQ-010", result: "fail", problems: [{ path: `${REQ}/request.md`, code: "SECURITY_ITEM_MISSING" }] });
    });
  });

  it("REQ-057/S-3/AC-3 a W3 request that cites a known item passes and keeps its warning", async () => {
    await withWorkspace({ ...SECURITY_FILES, [`${REQ}/request.md`]: `${W3_REQUEST}${CITED}` }, async (dir) => {
      await gateStories(dir);
      for (const flags of [[], ["--json"]]) {
        const result = await fx([...flags, "gate", "specs", "REQ-010"], dir);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const printed = result.stderr.split("\n").filter((line) => line.startsWith("warning: "));
        expect(printed, result.stderr).toHaveLength(1);
        expect(printed[0]).toMatch(/^warning: \.factory\/requests\/REQ-010\/request\.md:\d+ REQUEST_STORIES_MANY .*\b6\b/);
        const last = (await records(dir, GATES)).at(-1);
        expect(last).toMatchObject({ target: "REQ-010", result: "pass", problems: [], warnings: [{ path: `${REQ}/request.md`, code: "REQUEST_STORIES_MANY" }] });
        const fingerprints = Object.keys(last?.["fingerprints"] as Record<string, string>);
        expect(fingerprints).not.toContain(PLAN);
        expect(fingerprints).not.toContain(SECURITY_CHECKLIST);
        if (flags.length > 0) expect(JSON.parse(result.stdout)).toEqual(last);
      }
      const stories = (await records(dir, GATES)).filter((record) => record["target"] !== "REQ-010");
      expect(stories).toHaveLength(SIX.length);
      for (const story of stories) expect(story).not.toHaveProperty("warnings");
    });
  });
});

describe("REQ-066/S-4 the specs gate of a request asks for its probe", () => {
  it("REQ-066/S-4/AC-2 a W3 request with the security line only fails, and no longer once it gives its reason", async () => {
    await withWorkspace({ ...SECURITY_FILES, [`${REQ}/request.md`]: `${W3_NOTES}${CITED}` }, async (dir) => {
      await gateStories(dir);
      const refused = await fx(["gate", "specs", "REQ-010"], dir);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout).toContain("PROBE_LINE_MISSING");
      const last = (await records(dir, GATES)).at(-1);
      expect(last).toMatchObject({ target: "REQ-010", result: "fail", problems: [{ path: `${REQ}/request.md`, code: "PROBE_LINE_MISSING" }] });

      await writeFile(join(dir, REQ, "request.md"), `${W3_NOTES}${CITED}${NO_PROBE}`);
      const before = (await records(dir, GATES)).length;
      const again = await fx(["gate", "specs", "REQ-010"], dir);
      expect(again.stdout, again.stderr).toContain("gate specs REQ-010: ");
      expect(again.stdout + again.stderr).not.toContain("PROBE_");
      const after = await records(dir, GATES);
      expect(after).toHaveLength(before + 1);
      expect(JSON.stringify(after.at(-1))).not.toContain("PROBE_");
    });
  });

  it("REQ-066/S-4/AC-2 a probe that is a folder on the disk is a problem of the gate, not a crash", async () => {
    const files = { ...SECURITY_FILES, [`${REQ}/request.md`]: `${W3_NOTES}${CITED}**Probe**: probe.md\n`, [`${REQ}/probe.md/notes.md`]: "It works.\n" };
    await withWorkspace(files, async (dir) => {
      await gateStories(dir);
      const result = await fx(["gate", "specs", "REQ-010"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("PROBE_FILE_MISSING");
    });
  });
});
