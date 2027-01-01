/** The preflight and the turn of the machine: who waits, what runs meanwhile, and what the run proves after the wait. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, describe, expect, it } from "vitest";
import { holdTurn, says, turnIsFree, waitingLine, withTurnHome } from "../../support/machine-turn.ts";
import { git, preflightRepo, removePreflightRepos, stepLine } from "../../support/preflight-repo.ts";
import { endWithin, type FxEnd } from "../../support/signals.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

// The configuration of the integration tests sets the marker, and these tests are about the wait.
Reflect.deleteProperty(process.env, "FX_MACHINE");

const PREFLIGHT = join(repoRoot, "scripts", "preflight.ts");
const TABLE = ["format: 1", "documents:", "  - path: docs/", "checks:", "  - { ids: [sast], starts: [src/] }", '  - { ids: [others], starts: [test/, main.txt, "**/*.json"] }', ""].join("\n");
const SCRIPTS = { "test:linux": "node test/linux.mjs" };
/** The file that the step `test-linux` makes among the marks, with the marker it sees. */
const TESTED = "tested";

function linuxScript(marks: string): string {
  return `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(join(marks, TESTED))}, process.env.FX_MACHINE ?? "none");\n`;
}

interface PreflightFacts {
  /** The preflight of a change of documents, and whether the turn was free at its end. */
  readonly document: { readonly end: FxEnd; readonly output: string; readonly free: boolean };
  /** The preflight of a change of code. */
  readonly code: { readonly testedEarly: boolean; readonly seen: string; readonly head: string; readonly end: FxEnd; readonly stdout: string; readonly output: string };
  readonly freeAfter: boolean;
  /** The preflight of the same change with a file in the place of `.fx`, and whether its test step ran. */
  readonly noTurn: { readonly end: FxEnd; readonly output: string; readonly tested: boolean };
}

function preflightsOnce(): Promise<PreflightFacts> {
  return withTurnHome(async (world) => {
    const holder = await holdTurn(world);
    const env = { HOME: world.home, VITEST_MAX_WORKERS: "" };

    const documents = preflightRepo(SCRIPTS, { ".factory/check-scope.yaml": TABLE }, () => ({ "docs/a.md": "text\n" }));
    const first = world.processes.start([], documents.clone, env, PREFLIGHT);
    const documentEnd = await endWithin(first, performance.now(), 60_000);
    const document = { end: documentEnd, output: first.output(), free: await turnIsFree(world.home) };

    const { clone, marks } = preflightRepo(SCRIPTS, { ".factory/check-scope.yaml": TABLE }, (folder) => ({ "main.txt": "changed\n", "test/linux.mjs": linuxScript(folder) }));
    const badHome = join(marks, "bad-home");
    mkdirSync(badHome);
    writeFileSync(join(badHome, ".fx"), "");
    const without = world.processes.start([], clone, { ...env, HOME: badHome }, PREFLIGHT);
    const withoutEnd = await endWithin(without, performance.now(), 60_000);
    const noTurn = { end: withoutEnd, output: without.output(), tested: existsSync(join(marks, TESTED)) };

    const second = world.processes.start([], clone, env, PREFLIGHT);
    await says(second, waitingLine(world, holder));
    // Time for a step that did not wait to make its file.
    await sleep(2000);
    const testedEarly = existsSync(join(marks, TESTED));
    writeFileSync(join(clone, "main.txt"), "changed during the wait\n");
    git(["commit", "-q", "-a", "-m", "a commit during the wait"], clone);
    const head = git(["rev-parse", "HEAD"], clone);

    holder.signal("SIGKILL");
    const end = await endWithin(second, performance.now(), 120_000);
    const seen = existsSync(join(marks, TESTED)) ? readFileSync(join(marks, TESTED), "utf8") : "no test step ran";
    return { noTurn, document, code: { testedEarly, seen, head, end, stdout: second.stdout(), output: second.output() }, freeAfter: await turnIsFree(world.home) };
  });
}

let started: Promise<PreflightFacts> | undefined;
const run = (): Promise<PreflightFacts> => (started ??= preflightsOnce());

afterAll(removePreflightRepos);

describe("REQ-086/S-1 the preflight and the turn of the machine", () => {
  it("REQ-086/S-1/AC-5 a change of documents that no test reads ends while another holds the turn", async () => {
    const { document } = await run();
    expect(document.end, document.output).toEqual({ code: 0, signal: null });
    expect(stepLine(document.output, "test-linux")).toBe("step test-linux skip not needed for this change");
    expect(document.output).not.toContain("waiting for the machine turn");
    expect(document.free).toBe(false);
  });

  it("REQ-086/S-1/AC-5 a change of code runs no test step before the turn, and its steps see FX_MACHINE=skip", async () => {
    const { code, freeAfter } = await run();
    expect(code.testedEarly).toBe(false);
    expect(code.seen, code.output).toBe("skip");
    expect(code.end, code.output).toEqual({ code: 0, signal: null });
    expect(freeAfter).toBe(true);
  });

  it("REQ-086/S-1/AC-5 stops with exit code 1, before its steps, when the turn cannot be taken", async () => {
    const { noTurn } = await run();
    expect(noTurn.end, noTurn.output).toEqual({ code: 1, signal: null });
    expect(noTurn.output).toMatch(/^preflight: the turn of the machine cannot be taken in .*bad-home.*FX_MACHINE=skip/m);
    expect(noTurn.tested).toBe(false);
  });

  it("REQ-086/S-1/AC-5 proves the commit that stands after the wait", async () => {
    const { code } = await run();
    expect(code.stdout.split("\n"), code.output).toContain(`head ${code.head}`);
    expect(stepLine(code.stdout, "clean")?.startsWith("step clean pass"), code.output).toBe(true);
  });
});
